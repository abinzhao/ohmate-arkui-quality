import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CORE_VERSION, stableHash } from '@ohmate/contracts';
import { buildHostIntegration, codexMcpSection, type BuiltinSkills, type HostIntegrationInput } from '@ohmate/agent-integrations';
import { ConfigStore, ExtensionStore, HostConfigStore, registerExtensionOperation, redactValue } from '@ohmate/agent-runtime';
import type { Command } from './arguments.js';
import type { CliHost } from './host.js';
import { outcome, readInput, type CliIO, type CliResult } from './io.js';

/** 每次init只有一个明确目标，外部宿主配置与OHMate内部扩展启用保持独立。 */
export async function initCommand(command: Command, host: CliHost, io: CliIO): Promise<CliResult> {
  const o = command.options, kinds = ['skill', 'mcp', 'plugin'].filter(name => o[name]);
  if (kinds.length !== 1 || o.remove && o.recover) throw Error('CLI_ARGUMENT: init需要且只接受一个 --skill/--mcp/--plugin');
  const kind = kinds[0] as HostIntegrationInput['kind'], agent = String(o.agent ?? (o.path ? 'generic' : ''));
  if (!['codex', 'qoder', 'claude', 'opencode', 'trae', 'generic'].includes(agent))
    throw Error('CLI_ARGUMENT: 需要 --agent codex|qoder|claude|opencode|trae|generic 或 --path');
  if (agent === 'codex' && (kind === 'plugin' || o.path)) throw Error('HOST_TARGET: Codex只支持当前工程Skill/MCP');
  if ((o.remove || o.recover) && (agent !== 'codex' || kind !== 'mcp'))
    throw Error('CLI_ARGUMENT: 目录包使用 plugins remove/recover；init --remove/--recover用于Codex MCP配置');
  const apply = o.apply === true && !!host.approval, codex = agent === 'codex' && kind === 'mcp';
  if (codex) {
    const store = new HostConfigStore(host.root), config = await new ConfigStore(host.root).read();
    const transactionFile = path.join(host.root, '.ohmate/agent/host-config/transaction.json');
    const recovery = o.recover ? await readInput(transactionFile, io, 100 * 1024) : null;
    const plan = recovery === null ? await store.preview(o.remove ? null : codexMcpSection({
      node: process.execPath, cli: fileURLToPath(host.resources.workerEntry), projectRoot: host.root
    })) : null;
    const identity = plan?.identity ?? stableHash(recovery);
    const presented = plan ?? { operation: 'recover', identity, transaction: JSON.parse(recovery!) };
    if (!apply) return outcome({ plan: presented }, 'requiresApproval', 'REQUIRES_APPROVAL');
    io.error.write(JSON.stringify(redactValue({ plan: presented }), null, 2) + '\n');
    const id = recovery === null ? 'hostConfig.apply' : 'hostConfig.recover';
    const result = await host.runTool(id, async registry => {
      const verify = async () => {
        if ((await new ConfigStore(host.root).read()).revision !== config.revision) throw Error('CONFIG_CHANGED');
        if (plan ? (await store.preview(plan.requested)).identity !== identity :
          stableHash(await readInput(transactionFile, io, 100 * 1024)) !== identity) throw Error('HOST_STALE');
      };
      registry.register({
        id, version: CORE_VERSION, description: `${o.recover ? '恢复' : o.remove ? '移除' : '写入'}Codex工程MCP受管配置段；计划 ${identity}`,
        inputSchema: { type: 'object', properties: {}, additionalProperties: false }, outputSchema: {},
        effect: 'install', requiredCapabilities: ['host-config:write'], resourceLocks: ['host-config-operation'],
        timeoutMs: 30000, outputLimit: 65536
      }, async (_args, signal) => {
        await verify();
        if (plan) return { data: await store.apply(plan, signal) };
        await store.recover(signal); return { data: await store.list() };
      }, { projectRoot: host.root, targets: [path.join(host.root, '.codex/config.toml')],
        configRevision: config.revision, executableHash: stableHash({ version: CORE_VERSION, identity }), verify });
    }, io.signal);
    return outcome(result, result.status, result.error?.code ?? (result.status === 'completed' ? 'OK' : 'REQUIRES_APPROVAL'), result.missing);
  }
  const builtin: BuiltinSkills = JSON.parse(await readInput(path.join(host.resources.resources, 'skills.json'), io, 4 * 1024 * 1024));
  const built = buildHostIntegration({
    version: CORE_VERSION, node: process.execPath, cli: fileURLToPath(host.resources.workerEntry), projectRoot: host.root,
    agent: agent as HostIntegrationInput['agent'], kind, builtin,
    ...(o.path ? { output: path.resolve(String(o.path)) } : {})
  });
  const store = new ExtensionStore(host.root), plan = await store.preview(built.bundle, built.targets);
  if (!apply) return outcome({ plan, next: built.next, loaded: false }, 'requiresApproval', 'REQUIRES_APPROVAL');
  io.error.write(JSON.stringify(redactValue({ plan }), null, 2) + '\n');
  const result = await host.runTool('extensions.install',
    async registry => { await registerExtensionOperation(registry, host.root, store, plan); }, io.signal);
  return outcome({ result, next: built.next, loaded: false }, result.status,
    result.error?.code ?? (result.status === 'completed' ? 'OK' : 'REQUIRES_APPROVAL'), result.missing);
}
