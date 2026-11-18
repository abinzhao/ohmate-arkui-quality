import { stableHash, type VerifyConclusion, type VerifyData, type VerifyDevice, type VerifyStep } from '@quallens/contracts';

export interface VerifyInput {
  conclusion: VerifyConclusion;
  taskId?: string;
  failType?: string;
  reason?: string;
  device: VerifyDevice;
  bundleName: string;
  testPlan: string;
  successPart: string[];
  failPart: string[];
  log?: { file: string; bytes: number };
  screenshots: { file: string; bytes: number }[];
  missing: string[];
  artifactsRoot?: string;
  preconditions?: string[];
}

const CONCLUSION_TITLE: Record<VerifyConclusion, string> = {
  passed: '通过', failed: '未通过', unsupported: '工具不支持', 'invalid-plan': '计划不可执行', incomplete: '证据不足'
};

/** Project one CLI result into the shared verify payload without upgrading gaps into failures. */
export function verifyData(input: VerifyInput): VerifyData {
  const steps: VerifyStep[] = [
    ...input.successPart.map((text, index) => ({ index: index + 1, text, result: 'success' as const })),
    ...input.failPart.map((text, index) => ({ index: input.successPart.length + index + 1, text, result: 'fail' as const }))
  ].slice(0, 128);
  return {
    schemaVersion: 'quallens.verify/1.0',
    conclusion: input.conclusion,
    ...(input.taskId ? { taskId: input.taskId } : {}),
    ...(input.failType ? { failType: input.failType } : {}),
    ...(input.reason ? { reason: input.reason } : {}),
    device: input.device,
    bundleName: input.bundleName,
    testPlanHash: stableHash(input.testPlan),
    steps,
    ...(input.log ? { log: input.log } : {}),
    screenshots: input.screenshots.slice(0, 16),
    missing: input.missing.slice(0, 64),
    ...(input.artifactsRoot ? { artifactsRoot: input.artifactsRoot } : {}),
    ...(input.preconditions?.length ? { preconditions: input.preconditions.slice(0, 8) } : {})
  };
}

/** Markdown keeps the conclusion and the evidence boundary in one place. */
export function verifyMarkdown(data: VerifyData): string {
  const lines = [`# 功能验证：${CONCLUSION_TITLE[data.conclusion]}`, '',
    `- 结论：${CONCLUSION_TITLE[data.conclusion]}${data.failType ? `（${data.failType}）` : ''}`,
    `- 设备：${data.device.name}${data.device.serial ? `（${data.device.serial}）` : ''} / ${data.device.kind}`,
    `- 包名：${data.bundleName}`,
    `- 测试计划哈希：${data.testPlanHash.slice(0, 16)}`,
    ...(data.taskId ? [`- 校验 ID：${data.taskId}`] : []),
    ...(data.preconditions?.length ? [`- 环境前置：${data.preconditions.join('；')}`] : [])];
  if (data.steps.length) {
    lines.push('', '## 步骤', '');
    for (const step of data.steps) lines.push(`${step.index}. ${step.result === 'success' ? '✓' : '✗'} ${step.text}`);
  }
  if (data.reason) lines.push('', '## 原因', '', data.reason);
  if (data.log || data.screenshots.length) {
    lines.push('', '## 证据', '');
    if (data.log) lines.push(`- 设备日志：${data.log.file}（${data.log.bytes} 字节）`);
    for (const shot of data.screenshots) lines.push(`- 截图：${shot.file}（${shot.bytes} 字节）`);
  }
  if (data.missing.length) lines.push('', '## 缺口', '', ...data.missing.map(item => `- ${item}`));
  lines.push('', '> 该结论来自设备上的视觉判定，只说明本次计划内的步骤结果；不能替代读屏、性能、功耗或完整回归。');
  return `${lines.join('\n')}\n`;
}
