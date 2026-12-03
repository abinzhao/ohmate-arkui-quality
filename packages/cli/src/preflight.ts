import { preflight } from '@quallens/core';
import type { CliHost } from './host.js';
import type { Command } from './arguments.js';
import { outcome, type CliIO, type CliResult } from './io.js';

export async function preflightCommand(command: Command, host: CliHost, io: CliIO): Promise<CliResult> {
  const options = command.options;
  const product = typeof options.product === 'string' ? options.product.trim() : undefined;
  if (product !== undefined && !product) throw Error('CLI_ARGUMENT: --product 不能为空');
  const appanalyzer = typeof options.appanalyzer === 'string' ? options.appanalyzer.trim() : undefined;
  if (appanalyzer !== undefined && !appanalyzer) throw Error('CLI_ARGUMENT: --appanalyzer 需要工程内相对路径');
  const run = await preflight({ projectRoot: host.root, ...(product ? { product } : {}),
    ...(appanalyzer ? { appanalyzer } : {}), signal: io.signal });
  const missing = run.missing.length ? run.missing : [];
  return outcome(run, run.status, run.status === 'completed' ? 'OK' : run.status === 'cancelled' ? 'CANCELLED' : 'INCOMPLETE', missing);
}
