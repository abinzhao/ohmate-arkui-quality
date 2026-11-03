import path from 'node:path';
import { ConfigStore, ExtensionStore, registerExtensionOperation, validateBundle, validateConfig, redactValue,
  ExtensionControl, type ExtensionBundle, type ExtensionPlan } from '@ohmate/agent-runtime';
import type { Command } from './arguments.js';
import { required, integer } from './arguments.js';
import type { CliHost } from './host.js';
import { outcome, readInput, type CliIO, type CliResult } from './io.js';

const toolResult = (result: Awaited<ReturnType<CliHost['runTool']>>) => outcome(result.status === 'completed' ? result.data : result,
  result.status, result.error?.code ?? (result.status === 'requiresApproval' ? 'REQUIRES_APPROVAL' : result.status === 'completed' ? 'OK' : 'INCOMPLETE'), result.missing);
const preview = (plan: unknown): CliResult => outcome({ plan }, 'requiresApproval', 'REQUIRES_APPROVAL');
const present = (io: CliIO, plan: unknown): void => { io.error.write(JSON.stringify(redactValue({ plan }), null, 2) + '\n'); };
/** Skill/MCP和扩展都采用同一个声明式包，不猜测任意宿主配置。 */
export async function extensionCommand(command: Command, host: CliHost, io: CliIO): Promise<CliResult> {
  const [kind, operation] = command.name.split(' '), store = new ExtensionStore(host.root);
  const apply = command.options.apply === true && !!host.approval;
  if (kind === 'config') {
    const config = await new ConfigStore(host.root).read();
    if (operation === 'show') return outcome(config);
    const candidate = validateConfig(JSON.parse(await readInput(required(command, 'input'), io, 256 * 1024)));
    const revision = integer(command, 'revision', 0, Number.MAX_SAFE_INTEGER);
    if (revision === undefined) throw Error('CLI_ARGUMENT: 需要 --revision');
    if (revision !== config.revision) throw Error('CONFIG_CONFLICT');
    if (!apply) return preview({ operation: 'config.update', expectedRevision: revision, config: candidate, before: config });
    present(io, { operation: 'config.update', expectedRevision: revision, config: candidate, before: config });
    return toolResult(await host.updateConfig(candidate, revision, '更新当前工程Agent配置；不会启动模型或MCP进程', io.signal));
  }
  const state = await store.list();
  if (operation === 'list') {
    if (kind === 'plugins') return outcome(state);
    const config = await new ConfigStore(host.root).read();
    const servers = [];
    for (const [id, entry] of Object.entries(state.extensions)) {
      const bundle = await store.bundle(entry.hash);
      for (const server of bundle.manifest.mcpServers) servers.push({ extensionId: id, ...server,
        enabled: config.enabledMcpServers.includes(server.id) && config.enabledExtensions.includes(id) });
    }
    return outcome({ configured: config.enabledMcpServers, servers,
      builtin: [{ id: 'deveco', enabled: config.enabledMcpServers.includes('deveco'), startsOnlyAfterApproval: true }] });
  }
  if (operation === 'inspect') {
    const entry = state.extensions[command.args[0]];
    return outcome(entry ? { ...entry, bundle: await store.bundle(entry.hash) } :
      await validateBundle(JSON.parse(await readInput(command.args[0], io, 4 * 1024 * 1024))));
  }
  if (operation === 'check') {
    const id = command.args[0];
    if (!(await new ConfigStore(host.root).read()).enabledMcpServers.includes(id)) throw Error('MCP_ENABLE_REQUIRED');
    const result = await host.runTool(`mcp.${id}.connect`, (registry, signal) => host.mcp.configure(registry, signal), io.signal);
    return toolResult(result);
  }
  if (operation === 'recover') {
    const control = new ExtensionControl(host.root), plan = await control.preview({ action: 'recover' });
    if (!apply) return preview(plan);
    present(io, plan);
    const result = await host.runTool('extensions.recover', async registry => { await control.register(registry, plan); }, io.signal);
    return toolResult(result);
  }
  if (operation === 'enable' || operation === 'disable') {
    const control = new ExtensionControl(host.root);
    const plan = await control.preview({ action: operation, kind: kind === 'mcp' ? 'mcp' : 'extension', id: command.args[0] });
    if (!apply) return preview(plan);
    present(io, plan);
    return toolResult(await host.runTool('config.update', async registry => { await control.register(registry, plan); }, io.signal));
  }
  let plan: ExtensionPlan;
  if (operation === 'install') {
    const bundle: ExtensionBundle = await validateBundle(JSON.parse(await readInput(command.args[0], io, 4 * 1024 * 1024)));
    if (kind === 'skills' && !bundle.manifest.skills.length || kind === 'mcp' && !bundle.manifest.mcpServers.length)
      throw Error('EXTENSION_KIND: 包不含请求的能力');
    const target = command.options.path;
    plan = await store.preview(bundle, typeof target === 'string' ? [{
      host: 'generic', root: path.dirname(path.resolve(target)), directory: path.basename(target),
      prefix: typeof command.options.prefix === 'string' ? command.options.prefix : ''
    }] : []);
  } else {
    const id = command.args[0], config = await new ConfigStore(host.root).read();
    if (config.enabledExtensions.includes(id)) throw Error('EXTENSION_DISABLE_REQUIRED');
    plan = await store.previewUninstall(id, typeof command.options['target-key'] === 'string' ? [command.options['target-key']] : undefined);
  }
  if (!apply) return preview(plan);
  present(io, plan);
  return toolResult(await host.runTool(`extensions.${plan.operation}`,
    async registry => { await registerExtensionOperation(registry, host.root, store, plan); }, io.signal));
}
