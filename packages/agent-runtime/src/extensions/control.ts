import path from 'node:path';
import fs from 'node:fs/promises';
import { CORE_VERSION, stableHash } from '@ohmate/contracts';
import { ConfigStore, type ProjectAgentConfig } from '../storage/config.js';
import { managedDirectory, readBounded } from '../storage/files.js';
import type { ToolRegistry } from '../tools/registry.js';
import { ExtensionStore, type ExtensionPlan } from './store.js';
import { exact, extensionId, validateBundle, type ExtensionBundle } from './bundle.js';
import { registerExtensionOperation } from './service.js';

export interface ExtensionControlPlan {
  revision: number; extensionHash: string; action: string; before: unknown;
  change?: ExtensionPlan; config?: ProjectAgentConfig; recoveryHash?: string; identity: string;
}
/** 安装、配置及恢复共用审批注册，原生和终端只负责展示及确认。 */
export async function registerConfigOperation(registry: ToolRegistry, root: string, candidate: unknown,
  revision: number, description: string, guard?: { hash: string; verify: () => Promise<void> }): Promise<string> {
  const store = new ConfigStore(root), id = 'config.update';
  const config = structuredClone(candidate);
  registry.register({ id, version: CORE_VERSION, description,
    inputSchema: { type: 'object', properties: {}, additionalProperties: false }, outputSchema: {},
    effect: 'install', requiredCapabilities: ['config:write'], resourceLocks: ['config-operation', ...(guard ? ['extensions'] : [])],
    timeoutMs: 30000, outputLimit: 256 * 1024
  }, async () => { await guard?.verify(); return { data: await store.update(revision, config) }; }, {
    projectRoot: root, targets: [path.join(root, '.ohmate/agent/config.json')], configRevision: revision,
    executableHash: stableHash({ version: CORE_VERSION, candidate: config, extensionHash: guard?.hash ?? null }),
    verify: async () => { if ((await store.read()).revision !== revision) throw Error('CONFIG_CONFLICT'); await guard?.verify(); }
  });
  return id;
}
export class ExtensionControl {
  readonly store: ExtensionStore;
  private readonly config: ConfigStore;
  constructor(readonly root: string) { this.store = new ExtensionStore(root); this.config = new ConfigStore(root); }
  async catalog() {
    const state = await this.store.list(), config = await this.config.read();
    const extensions = await Promise.all(Object.entries(state.extensions).map(async ([id, value]) => {
      const bundle = await this.store.bundle(value.hash);
      return { ...bundle.manifest, ...value, id, enabled: config.enabledExtensions.includes(id),
        versions: await Promise.all(value.versions.map(async hash => ({ hash, version: (await this.store.bundle(hash)).manifest.version }))) };
    }));
    return { revision: config.revision, extensions, targets: state.targets, enabledMcpServers: config.enabledMcpServers,
      builtinMcp: { id: 'deveco', enabled: config.enabledMcpServers.includes('deveco') } };
  }
  /** 只读取用户明确选中的JSON，不访问敏感路径或通过符号链接导入。 */
  async importFile(file: string): Promise<ExtensionControlPlan> {
    if (typeof file !== 'string' || !path.isAbsolute(file) || !file.endsWith('.json') || file.length > 4096 ||
      /[\0\r\n]/.test(file) || file.split(path.sep).some(part => /^(\.env(?:\.|$)|\.ssh$|\.gnupg$|credentials|secrets?)/i.test(part)))
      throw Error('CONTROL_PATH');
    const absolute = path.resolve(file), base = path.parse(absolute).root;
    let ancestor = base;
    for (const part of path.relative(base, path.dirname(absolute)).split(path.sep).filter(Boolean)) {
      ancestor = path.join(ancestor, part);
      const stat = await fs.lstat(ancestor);
      if (stat.isSymbolicLink()) throw Error('STORAGE_SYMLINK');
      if (!stat.isDirectory()) throw Error('STORAGE_DIRECTORY');
    }
    const text = new TextDecoder('utf-8', { fatal: true }).decode(await readBounded(absolute, 4 * 1024 * 1024));
    return this.preview({ action: 'install', bundle: JSON.parse(text) });
  }
  async preview(request: Record<string, unknown>): Promise<ExtensionControlPlan> {
    const action = request.action;
    const keys = action === 'install' ? ['action', 'bundle'] : action === 'restore' ? ['action', 'id', 'hash'] :
      action === 'uninstall' ? ['action', 'id'] : action === 'recover' ? ['action'] : ['action', 'kind', 'id'];
    if (Object.keys(request).length !== keys.length || keys.some(key => !Object.hasOwn(request, key))) throw Error('CONTROL_ARGUMENT');
    const current = await this.config.read(), state = await this.store.list();
    const body: Omit<ExtensionControlPlan, 'identity'> = {
      revision: current.revision, extensionHash: stableHash(state), action: String(action), before: state
    };
    if (action === 'install') body.change = await this.store.preview(await validateBundle(request.bundle as ExtensionBundle), []);
    else if (action === 'restore') {
      const id = extensionId(request.id as string), entry = state.extensions[id], hash = request.hash as string;
      if (!entry?.versions.includes(hash)) throw Error('EXTENSION_VERSION');
      if (current.enabledExtensions.includes(id)) throw Error('EXTENSION_DISABLE_REQUIRED');
      body.change = await this.store.preview(await this.store.bundle(hash),
        Object.values(state.targets).filter(receipt => receipt.extensionId === id).map(receipt => receipt.target));
    } else if (action === 'uninstall') {
      const id = extensionId(request.id as string);
      if (current.enabledExtensions.includes(id)) throw Error('EXTENSION_DISABLE_REQUIRED');
      body.change = await this.store.previewUninstall(id);
    } else if (action === 'enable' || action === 'disable') {
      const id = request.id as string, kind = request.kind, enabled = action === 'enable';
      if (kind !== 'extension' && kind !== 'mcp') throw Error('CONTROL_ARGUMENT');
      if (kind === 'extension') {
        extensionId(id);
        if (enabled && !state.extensions[id]) throw Error('EXTENSION_NOT_FOUND');
      } else {
        if (typeof id !== 'string' || !/^[a-z][a-z0-9_-]{1,47}$/.test(id)) throw Error('CONTROL_ARGUMENT');
        if (enabled && id !== 'deveco') {
          let found = false;
          for (const [extension, value] of Object.entries(state.extensions))
            if (current.enabledExtensions.includes(extension) &&
              (await this.store.bundle(value.hash)).manifest.mcpServers.some(server => server.id === id)) found = true;
          if (!found) throw Error('MCP_EXTENSION_ENABLE_REQUIRED');
        }
      }
      const field = kind === 'mcp' ? 'enabledMcpServers' : 'enabledExtensions';
      body.before = current;
      body.config = { ...current, [field]: enabled ? [...new Set([...current[field], id])] : current[field].filter(value => value !== id) };
    } else if (action === 'recover') {
      const text = await this.recoveryText(); body.before = JSON.parse(text); body.recoveryHash = stableHash(text);
    } else throw Error('CONTROL_ARGUMENT');
    if (body.change) {
      const entry = state.extensions[body.change.extensionId];
      body.before = { state, bundle: entry ? await this.store.bundle(entry.hash) : null };
    }
    return { ...body, identity: stableHash(body) };
  }
  private async recoveryText(): Promise<string> {
    const folder = await managedDirectory(this.root, ['.ohmate', 'agent', 'extensions']);
    return new TextDecoder('utf-8', { fatal: true }).decode(await readBounded(path.join(folder, 'transaction.json'), 4 * 1024 * 1024));
  }
  async register(registry: ToolRegistry, raw: ExtensionControlPlan): Promise<string> {
    exact(raw, ['revision', 'extensionHash', 'action', 'before', 'change', 'config', 'recoveryHash', 'identity']);
    const plan = structuredClone(raw), { identity, ...body } = plan;
    if (stableHash(body) !== identity) throw Error('CONTROL_STALE');
    if ((await this.config.read()).revision !== plan.revision) throw Error('CONFIG_CONFLICT');
    if (plan.change) {
      if (!['install', 'restore', 'uninstall'].includes(plan.action)) throw Error('CONTROL_ARGUMENT');
      return registerExtensionOperation(registry, this.root, this.store, plan.change, plan.revision);
    }
    if (plan.config) return registerConfigOperation(registry, this.root, plan.config, plan.revision,
      `${plan.action} 扩展配置 · 计划 ${identity}；不自动启动MCP`, {
        hash: plan.extensionHash,
        verify: async () => { if (stableHash(await this.store.list()) !== plan.extensionHash) throw Error('EXTENSION_STALE'); }
      });
    if (plan.action !== 'recover' || !plan.recoveryHash) throw Error('CONTROL_ARGUMENT');
    const verify = async () => {
      if (stableHash(await this.recoveryText()) !== plan.recoveryHash) throw Error('EXTENSION_STALE');
      if ((await this.config.read()).revision !== plan.revision) throw Error('CONFIG_CONFLICT');
    };
    await verify();
    const id = 'extensions.recover';
    registry.register({ id, version: CORE_VERSION, description: `恢复中断的扩展事务 ${plan.recoveryHash}；用户改动会阻断`,
      inputSchema: { type: 'object', properties: {}, additionalProperties: false }, outputSchema: {},
      effect: 'install', requiredCapabilities: ['extensions:write'], resourceLocks: ['extension-operation'],
      timeoutMs: 30000, outputLimit: 256 * 1024
    }, async (_args, signal) => { await verify(); await this.store.recover(signal); return { data: await this.store.list() }; }, {
      projectRoot: this.root, targets: [path.join(this.root, '.ohmate/agent/extensions/transaction.json')],
      executableHash: plan.recoveryHash, configRevision: plan.revision, verify
    });
    return id;
  }
}
