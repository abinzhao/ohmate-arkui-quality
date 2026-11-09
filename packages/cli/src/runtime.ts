import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { CORE_VERSION, stableHash } from '@quallens/contracts';
import { RuntimeStore, redactValue } from '@quallens/agent-runtime';
import { required, type Command } from './arguments.js';
import type { CliHost } from './host.js';
import { outcome, type CliIO, type CliResult } from './io.js';

/** 用户级安装也通过当前宿主审批链；命令参数不能携带批准值或自动下载来源。 */
export async function runtimeCommand(command: Command, host: CliHost, io: CliIO): Promise<CliResult> {
  const home = await fs.realpath(path.resolve(String(command.options.home ?? os.homedir())));
  const store = new RuntimeStore(home), operation = command.name.split(' ')[1];
  if (operation === 'check') return outcome({ ...await store.check(), pending: (await store.pending())?.identity ?? null,
    node: { path: process.execPath, version: process.versions.node } });
  const plan = operation === 'install' ? await store.previewInstall({
    source: path.resolve(command.args[0]), version: required(command, 'release'), manifestHash: required(command, 'manifest-hash')
  }) : operation === 'use' ? await store.previewUse(command.args[0]) : operation === 'remove' ? await store.previewRemove() : null;
  const pending = operation === 'recover' ? await store.pending() : null;
  if (operation === 'recover' && !pending) return outcome({ pending: null });
  const identity = plan?.identity ?? pending!.identity;
  const shown = { plan: plan ?? { operation, identity, transaction: pending }, home,
    activation: '仅影响后续启动；旧版本路径保留。remove解除活动版本，不删除固定路径消费者的资源。' };
  if (!command.options.apply || !host.approval) return outcome(shown, 'requiresApproval', 'REQUIRES_APPROVAL');
  io.error.write(JSON.stringify(redactValue(shown), null, 2) + '\n');
  const id = `runtime.${operation}`;
  const result = await host.runTool(id, async registry => {
    const verify = async () => {
      const current = plan?.operation === 'install' ? await store.previewInstall(plan.request!) :
        plan?.operation === 'use' ? await store.previewUse(plan.selected!) : plan ? await store.previewRemove() : await store.pending();
      if (current?.identity !== identity) throw Error('RUNTIME_STALE');
    };
    registry.register({
      id, version: CORE_VERSION, description: `受管CLI ${operation}，计划 ${identity}`,
      inputSchema: { type: 'object', properties: {}, additionalProperties: false }, outputSchema: {},
      effect: 'install', requiredCapabilities: ['runtime:install'], resourceLocks: ['runtime-operation'],
      timeoutMs: 30000, outputLimit: 256 * 1024
    }, async (_args, signal) => {
      await verify();
      if (plan) return { data: await store.apply(plan, signal) };
      await store.recover(signal); return { data: await store.check() };
    }, { projectRoot: host.root, targets: [path.join(home, '.quallens/runtime')],
      configRevision: plan?.revision ?? pending!.before.revision,
      executableHash: stableHash({ version: CORE_VERSION, identity }), verify });
  }, io.signal);
  return outcome(result.data ?? result, result.status,
    result.error?.code ?? (result.status === 'completed' ? 'OK' : 'REQUIRES_APPROVAL'), result.missing);
}
