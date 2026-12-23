import path from 'node:path';
import type { CrashReviewSendPlan } from '@quallens/contracts';
import { crashComparisonSummary, readCrashComparisonSummary, runCrashComparison, saveCrashComparisonReport } from '@quallens/agent-runtime';
import { analysisInputName } from '@quallens/core';
import { required, type Command } from './arguments.js';
import type { CliHost } from './host.js';
import { outcome, type CliIO, type TerminalControls } from './io.js';
import { approvalRequest, confirm } from './approval.js';
import { terminalText } from './fix-diff.js';

function projectRelative(root: string, value: string): string {
  const name = path.isAbsolute(value) ? path.relative(root, value).split(path.sep).join('/') : value;
  try { return analysisInputName(name); }
  catch { throw Error('CRASH_COMPARE_INPUT: 路径必须指向工程内的普通文件'); }
}

export async function crashCompareCommand(command: Command, host: CliHost, io: CliIO, terminal: TerminalControls) {
  const options = command.options;
  if (command.args.length) {
    if (command.args[0] !== 'show' || command.args.length !== 2 ||
      ['input', 'manifest', 'model', 'output', 'report-format', 'save', 'compact', 'plan', 'confirm-plan',
        'dsh-approval', 'dsh-review'].some(key => options[key] !== undefined))
      throw Error('CLI_ARGUMENT: 用法为 quallens crash compare show <报告ID>');
    return outcome(await readCrashComparisonSummary(host.root, command.args[1]!));
  }
  if ((typeof options.input === 'string') === (typeof options.manifest === 'string'))
    throw Error('CLI_ARGUMENT: --input 和 --manifest 必须二选一');
  if (options.compact && options.output !== undefined)
    throw Error('CLI_ARGUMENT: --compact 不能与 --output 同用；本地留档请用 --save');
  const dsh = options['dsh-review'] === true, legacy = options['dsh-approval'] === true;
  const preview = options.plan === true, confirmedHash = options['confirm-plan'];
  if (preview || confirmedHash !== undefined) {
    if (dsh || legacy || typeof options.model !== 'string')
      throw Error('CLI_ARGUMENT: --plan 和 --confirm-plan 仅用于独立 CLI 的 --model 复核');
    if (preview && (confirmedHash !== undefined || options.save || options.compact || options.output !== undefined))
      throw Error('CLI_ARGUMENT: --plan 只预览发送范围，不接收确认、留档、摘要或导出参数');
    if (confirmedHash !== undefined && (terminal.interactive || !/^[a-f0-9]{64}$/.test(String(confirmedHash))))
      throw Error('CLI_ARGUMENT: --confirm-plan 仅在无交互终端时使用，须填写完整的计划哈希');
  }
  if (options['dsh-approval'] && (!terminal.interactive || !options.compact || !options.save || options['report-format']))
    return outcome(null, 'requiresApproval', 'APPROVAL_REQUIRED', ['DSH 对照需要真实终端单次批准，并仅回传本地报告摘要。']);
  if (typeof options.output === 'string' && options.output !== '-') projectRelative(host.root, options.output);
  if (!legacy || dsh) {
    if (dsh && (legacy || options['report-format'] || !options.compact || options.format !== 'json'))
      throw Error('CLI_ARGUMENT: DSH 复核只返回 JSON 摘要，不能使用旧审批或导出参数');
    const modelId = typeof options.model === 'string' ? options.model : undefined;
    if (dsh && modelId && !terminal.interactive)
      return outcome(null, 'requiresApproval', 'APPROVAL_REQUIRED', ['大模型复核须在真实终端确认当次发送范围。']);
    const authorize = !preview && (terminal.interactive || typeof confirmedHash === 'string')
      ? async (plan: Readonly<CrashReviewSendPlan>) => {
        if (typeof confirmedHash === 'string') return confirmedHash;
        const request = approvalRequest(host.root, [], 'crash.review.send', '向所选模型发送限定的故障证据摘要', plan,
          { capabilities: ['model-send', ...(options.save ? ['write-report'] : [])], configRevision: plan.model.configRevision });
        if (dsh) {
          // 专用协议行只给受信宿主读取，不含输入路径、证据内容或凭据。
          const notice = { requestId: request.id, origin: plan.model.origin, model: plan.model.modelId,
            configId: plan.model.configId, samples: plan.samples };
          io.error.write(`QL-CRASH-REVIEW:${Buffer.from(JSON.stringify(notice)).toString('base64url')}\n`);
        } else io.error.write([
          terminalText(`向 ${plan.model.origin} 的 ${plan.model.modelId}（配置 ${plan.model.configId}）发送 ${plan.samples} 例摘要：${plan.dataCategories.join('、')}。`),
          `计划哈希：${plan.planHash}；待发正文总计 ${plan.payloads.reduce((size, payload) => size + payload.bytes, 0)} 字节。`
        ].join('\n') + '\n');
        await confirm(terminal, request, true);
        return plan.planHash;
      } : undefined;
    const report = await runCrashComparison({ projectRoot: host.root, ...(dsh ? { host: 'dsh' as const } : {}),
      knowledge: await host.loadKnowledge(), signal: io.signal,
      ...(modelId === undefined ? {} : { review: { modelId, ...(authorize ? { authorize } : {}) } }),
      ...(typeof options.input === 'string' ? { input: projectRelative(host.root, options.input) }
        : { manifest: projectRelative(host.root, options.manifest as string) }) });
    if (typeof options.input === 'string' && report.cases[0]?.inputStatus === 'invalid')
      return outcome(null, 'failed', 'CRASH_COMPARE_INPUT', ['日志或问题包未通过校验。']);
    if (preview && report.review.status === 'approval-required' && report.review.plan)
      return outcome(report.review.plan);
    const stored = options.save && report.status !== 'cancelled' &&
      (report.review.status === 'approved' || report.review.status === 'not-requested');
    if (stored) await saveCrashComparisonReport(host.root, report);
    const { reportId, ...summary } = crashComparisonSummary(report);
    const data = options.compact ? { ...summary, ...(stored ? { reportId } : {}) } : report;
    if (report.review.status === 'rejected') return outcome(data, 'requiresApproval', 'APPROVAL_REJECTED');
    if (!dsh && report.review.status === 'approval-required')
      return outcome(data, 'requiresApproval', 'APPROVAL_REQUIRED', ['先用 --plan 检查外发范围，再用 --confirm-plan <计划哈希> 确认。']);
    if (!dsh && report.review.status === 'stale')
      return outcome(data, 'requiresApproval', 'CRASH_COMPARE_STALE', ['重新检查并确认当前外发计划。']);
    return outcome(data, report.status, report.status === 'completed' ? 'OK'
      : report.status === 'cancelled' ? 'CANCELLED' : 'INCOMPLETE');
  }
  const modelId = required(command, 'model');
  const report = await runCrashComparison({ projectRoot: host.root, modelId, knowledge: await host.loadKnowledge(), signal: io.signal,
    approve: async snapshot => {
      await confirm(terminal, approvalRequest(snapshot.projectRoot, [], 'crash.compare',
        '运行本机故障对照并保存报告（只回传摘要）', snapshot,
        { capabilities: ['local-model', 'write-report'], configRevision: snapshot.configRevision }), true);
    },
    ...(typeof options.input === 'string' ? { input: projectRelative(host.root, options.input) }
      : { manifest: projectRelative(host.root, options.manifest as string) }) });
  if (typeof options.input === 'string' && report.cases[0]?.inputStatus === 'invalid')
    return outcome(null, 'failed', 'CRASH_COMPARE_INPUT', ['日志或问题包不存在、不可读或未通过安全校验。']);
  if (options.save) await saveCrashComparisonReport(host.root, report);
  return outcome(options.compact ? crashComparisonSummary(report) : report, report.status,
    report.status === 'completed' ? 'OK' : report.status === 'cancelled' ? 'CANCELLED' : 'INCOMPLETE',
    report.status === 'incomplete' ? ['部分样本缺少规则或模型复核结果；详见对照报告。'] : []);
}
