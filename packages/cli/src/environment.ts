import fs from 'node:fs/promises';
import path from 'node:path';
import { CORE_VERSION, stableHash } from '@quallens/contracts';
import { EnvironmentInstaller } from '@quallens/toolchain';
import { redactValue } from '@quallens/agent-runtime';
import type { Command } from './arguments.js';
import type { CliHost } from './host.js';
import { outcome, type CliIO, type CliResult } from './io.js';

export async function environmentCommand(command: Command, host: CliHost, io: CliIO): Promise<CliResult> {
  if (command.name === 'environment check') {
    const result = await host.call('toolchain.environment', {}, io.signal);
    return outcome(result.data, result.status, result.error?.code ?? 'OK');
  }
  const installer = new EnvironmentInstaller();
  try {
    if (command.options.apply && !host.approval)
      return outcome({ message: '安装需要真实 TTY 审批；请在终端重新执行并输入请求 ID。' }, 'requiresApproval', 'REQUIRES_APPROVAL');
    const version = typeof command.options.version === 'string' ? command.options.version : undefined;
    const offline = typeof command.options.offline === 'string' ? path.resolve(command.options.offline) : undefined;
    const plan = await installer.preview({ version, offline }, io.signal), download = command.name === 'environment download';
    const destination = download ? await fs.realpath(path.resolve(command.args[0])) : undefined;
    const shown = { plan, ...(destination ? { destination } : offline ? { offlineDirectory: offline } : {}) };
    if (!command.options.apply || !host.approval) return outcome(shown, 'requiresApproval', 'REQUIRES_APPROVAL');
    io.error.write(JSON.stringify(redactValue(shown), null, 2) + '\n');
    const result = download ? await host.runTool('environment.download', async registry => {
      registry.register({
        id: 'environment.download', version: CORE_VERSION, description: `下载 DevEco CLI ${plan.cli.version} 的官方归档至${destination}；清单${plan.identity}`,
        inputSchema: { type: 'object', properties: {}, additionalProperties: false }, outputSchema: {},
        effect: 'install', requiredCapabilities: ['environment:download'], resourceLocks: ['environment-download'],
        timeoutMs: 400000, outputLimit: 8192
      }, async (_args, signal) => {
        await installer.download(destination!, signal, text => io.error.write(text + '\n'), plan);
        return { data: { directory: destination, platform: plan.platform, identity: plan.identity } };
      }, { projectRoot: host.root, targets: [destination!], configRevision: 0, executableHash: stableHash(plan) });
    }, io.signal) : await host.runTool('environment.install', async registry => {
      registry.register({
        id: 'environment.install', version: CORE_VERSION,
        description: `安装 DevEco CLI ${plan.cli.version}${plan.knowledgebase ? ` / 文档 ${plan.knowledgebase.version}` : ''} 到 ${plan.target}；清单${plan.identity}`,
        inputSchema: { type: 'object', properties: {}, additionalProperties: false }, outputSchema: {},
        effect: 'install', requiredCapabilities: ['environment:install'], resourceLocks: ['environment-install'],
        timeoutMs: 400000, outputLimit: 8192
      }, async (_args, signal) => {
        const installed = await installer.install(plan, signal, offline, text => io.error.write(text + '\n'));
        return { data: { identity: installed.identity, root: installed.root, node: installed.node, cli: installed.cli,
          cliVersion: installed.cliVersion, knowledgebaseVersion: installed.knowledgebaseVersion } };
      }, { projectRoot: host.root, targets: [plan.target], configRevision: 0, executableHash: stableHash(plan) });
    }, io.signal);
    return outcome(result.data ?? result, result.status, result.error?.code ?? (result.status === 'completed' ? 'OK' : 'REQUIRES_APPROVAL'));
  } finally { await installer.close(); }
}
