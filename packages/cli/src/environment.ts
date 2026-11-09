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
    const plan = await installer.preview(), download = command.name === 'environment download';
    const destination = download ? await fs.realpath(path.resolve(command.args[0])) : undefined;
    const args = command.options.offline ? { offlineDirectory: path.resolve(String(command.options.offline)) } : {};
    const shown = { plan, ...(destination ? { destination } : args) };
    if (!command.options.apply || !host.approval) return outcome(shown, 'requiresApproval', 'REQUIRES_APPROVAL');
    io.error.write(JSON.stringify(redactValue(shown), null, 2) + '\n');
    const result = download ? await host.runTool('environment.download', async registry => {
      registry.register({
        id: 'environment.download', version: CORE_VERSION, description: `下载固定版本离线依赖包至${destination}；清单${plan.identity}`,
        inputSchema: { type: 'object', properties: {}, additionalProperties: false }, outputSchema: {},
        effect: 'install', requiredCapabilities: ['environment:download'], resourceLocks: ['environment-download'],
        timeoutMs: 400000, outputLimit: 8192
      }, async (_args, signal) => {
        await installer.download(destination!, signal, text => io.error.write(text + '\n'));
        return { data: { directory: destination, platform: plan.platform, identity: plan.identity } };
      }, { projectRoot: host.root, targets: [destination!], configRevision: 0, executableHash: stableHash(plan) });
    }, io.signal) : await host.call('toolchain.install', args, io.signal);
    return outcome(result.data ?? result, result.status, result.error?.code ?? (result.status === 'completed' ? 'OK' : 'REQUIRES_APPROVAL'));
  } finally { await installer.close(); }
}
