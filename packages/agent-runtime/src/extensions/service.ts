import fs from 'node:fs/promises';
import path from 'node:path';
import { CORE_VERSION, stableHash } from '@ohmate/contracts';
import { ConfigStore } from '../storage/config.js';
import type { ToolRegistry } from '../tools/registry.js';
import { ExtensionStore, type ExtensionPlan } from './store.js';

/** The host supplies a reviewed, immutable plan. Models cannot replace its bundle, destination or revision. */
export async function registerExtensionOperation(registry: ToolRegistry, projectRoot: string, store: ExtensionStore,
  raw: ExtensionPlan, expectedRevision?: number,
  options: { prepare?: (signal: AbortSignal) => Promise<void>; timeoutMs?: number } = {}): Promise<string> {
  const root = await fs.realpath(projectRoot), plan = structuredClone(raw), { identity, ...body } = plan;
  if (stableHash(body) !== identity) throw Error('EXTENSION_STALE');
  const config = await new ConfigStore(root).read(), id = `extensions.${plan.operation}`;
  if (expectedRevision !== undefined && config.revision !== expectedRevision) throw Error('CONFIG_CONFLICT');
  const verify = async () => {
    if ((await new ConfigStore(root).read()).revision !== config.revision) throw Error('CONFIG_CHANGED');
    if ((await store.list()).revision !== plan.revision) throw Error('EXTENSION_STALE');
  };
  registry.register({
    id, version: CORE_VERSION,
    description: `${plan.operation === 'install' ? '安装' : '卸载'}扩展 ${plan.extensionId}${plan.bundle ? `/${plan.bundle.manifest.version}` : ''}；${plan.targets.length}个目标，计划 ${plan.identity}`,
    inputSchema: { type: 'object', additionalProperties: false, properties: {} }, outputSchema: {},
    effect: 'install', requiredCapabilities: ['extensions:write'], resourceLocks: ['extension-operation'],
    timeoutMs: options.timeoutMs ?? 30000, outputLimit: 256 * 1024
  }, async (_args, signal) => {
    await options.prepare?.(signal);
    await verify();
    return { data: plan.operation === 'install' ? await store.install(plan, signal) : await store.uninstall(plan, signal) };
  }, { projectRoot: root, targets: [await fs.realpath(store.root), ...plan.targets.map(target => path.join(target.root, target.directory))],
    configRevision: config.revision, executableHash: stableHash({ version: CORE_VERSION, plan: plan.identity }), verify });
  return id;
}
