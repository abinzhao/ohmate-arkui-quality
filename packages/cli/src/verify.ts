import type { ToolResult } from '@quallens/contracts';
import type { Command } from './arguments.js';
import type { CliHost } from './host.js';
import { outcome, readInput, type CliIO, type CliResult } from './io.js';

const MAX_PLAN_BYTES = 8000;
const BUNDLE = /^[A-Za-z][\w]*(?:\.[A-Za-z][\w]*){1,15}$/;

function text(value: unknown, limit: number, name: string): string | undefined {
  if (value === undefined) return undefined;
  const trimmed = String(value).trim();
  if (!trimmed) return undefined;
  if (trimmed.length > limit) throw Error(`CLI_ARGUMENT: ${name} 不能超过 ${limit} 字符`);
  return trimmed;
}

/**
 * Functional verification is a device write: it launches the app and drives the
 * UI, so it needs the same real-TTY approval as capture and design verify.
 */
export async function verifyCommand(command: Command, host: CliHost, io: CliIO): Promise<CliResult> {
  if (command.options.apply !== true || !host.approval) {
    return outcome({ command: 'verify run', requires: '--apply 与真实 TTY 批准' }, 'requiresApproval',
      'REQUIRES_APPROVAL', ['功能验证会启动应用并在设备上执行点击、滑动与输入；请在真实终端加 --apply 后批准']);
  }
  const inline = text(command.options['test-plan'], MAX_PLAN_BYTES, '--test-plan');
  const file = command.options['plan-file'];
  if (inline && file !== undefined) throw Error('CLI_ARGUMENT: --test-plan 与 --plan-file 不能同时使用');
  const plan = inline ?? (typeof file === 'string' ? (await readInput(file, io, MAX_PLAN_BYTES)).trim() : undefined);
  if (!plan) throw Error('CLI_ARGUMENT: 需要 --test-plan <步骤与预期> 或 --plan-file <文件|->');
  if (/[\u0000]/.test(plan)) throw Error('CLI_ARGUMENT: 测试计划不能包含控制字符');
  const bundle = text(command.options.bundle, 200, '--bundle');
  if (bundle && !BUNDLE.test(bundle)) throw Error('CLI_ARGUMENT: --bundle 必须是合法包名');
  const device = text(command.options.device, 128, '--device');
  if (device && /[\u0000-\u001f]/.test(device)) throw Error('CLI_ARGUMENT: --device 不能包含控制字符');
  const keywords = text(command.options['log-keywords'], 200, '--log-keywords');
  const result = await host.call('verify.run', { testPlan: plan,
    ...(bundle ? { bundleName: bundle } : {}), ...(device ? { device } : {}),
    freshStart: command.options['no-fresh-start'] !== true, ...(keywords ? { logKeywords: keywords } : {}) }, io.signal);
  return projectVerify(result);
}

/** The tool already resolved the conclusion; the CLI only maps it to an exit status. */
function projectVerify(result: ToolResult): CliResult {
  if (result.error) {
    const code = result.error.code ?? 'VERIFY_FAILED';
    const incomplete = /UNAVAILABLE|INCOMPLETE|_REQUIRED$|_NOT_READY$/.test(code);
    return outcome({ error: result.error }, incomplete ? 'incomplete' : 'failed', code, [result.error.message]);
  }
  const data = (result.data && typeof result.data === 'object' ? result.data : {}) as Record<string, unknown>;
  const conclusion = typeof data.conclusion === 'string' ? data.conclusion : 'incomplete';
  const status = conclusion === 'passed' ? 'completed' : conclusion === 'failed' ? 'failed' : 'incomplete';
  const code = conclusion === 'passed' ? 'OK' : conclusion === 'failed' ? 'VERIFY_FAILED' :
    conclusion === 'unsupported' ? 'VERIFY_UNSUPPORTED' : conclusion === 'invalid-plan' ? 'VERIFY_INVALID_PLAN' : 'VERIFY_INCOMPLETE';
  return outcome(data, status, code, result.missing);
}
