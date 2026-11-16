/**
 * 测试报告指引：不新增静态规则，只把 `quallens.tests/1` 的现场状态映射成
 * 下一步动作，并保留技能依据（skill/path/section/hash）。
 *
 * 指引是建议，不是结论：它不改变报告状态、覆盖率判定或退出码。
 */
export interface TestGuidanceSource { skill: string; path: string; section: string; hash: string }
export interface TestGuidanceItem extends TestGuidanceSource {
  id: string;
  priority: 'action' | 'info';
  title: string;
  titleEn: string;
  detail: string;
  detailEn: string;
}

const sources: Record<string, TestGuidanceSource> = {
  'TEST-GUIDE-NO-CASES': { skill: 'hmos-local-test', path: 'SKILL.md', section: '测试文件到参数的推断', hash: '0900d52e4285d1eb4367636898b9ee46e20a544368800d21e79ddc174c2f35b1' },
  'TEST-GUIDE-FAILED': { skill: 'hmos-local-test', path: 'SKILL.md', section: '技能入口 / 命令行参数', hash: '0900d52e4285d1eb4367636898b9ee46e20a544368800d21e79ddc174c2f35b1' },
  'TEST-GUIDE-COVERAGE': { skill: 'hmos-instrument-test', path: 'SKILL.md', section: '技能入口 / 命令行参数', hash: '09f6f6a842ba7f9fe9edc758e8001819e80347f25e191b8f63894316996cdd48' },
  'TEST-GUIDE-INSTRUMENT': { skill: 'hmos-instrument-test', path: 'SKILL.md', section: '使用场景', hash: '09f6f6a842ba7f9fe9edc758e8001819e80347f25e191b8f63894316996cdd48' }
};

interface ReportView {
  execution?: { type?: unknown; coverage?: unknown };
  cases?: unknown;
  coverage?: unknown;
}

/** 只读报告投影；未知或缺失字段按“未提供”处理，不推断执行结果。 */
export function testGuidance(report: unknown): TestGuidanceItem[] {
  if (!report || typeof report !== 'object' || Array.isArray(report)) return [];
  const view = report as ReportView;
  const cases = Array.isArray(view.cases) ? view.cases : [];
  const failed = cases.some(item => item && typeof item === 'object' && (item as { status?: unknown }).status === 'failed');
  const coverageRequested = view.execution?.coverage === true;
  const hasCoverage = view.coverage !== undefined && view.coverage !== null;
  const instrument = view.execution?.type === 'instrument';
  const items: TestGuidanceItem[] = [];
  const add = (id: keyof typeof sources, priority: TestGuidanceItem['priority'],
    title: string, titleEn: string, detail: string, detailEn: string) =>
    items.push({ id, priority, title, titleEn, detail, detailEn, ...sources[id] });
  if (!cases.length) add('TEST-GUIDE-NO-CASES', 'action',
    '未从结果中识别到测试用例',
    'No test cases were parsed from the result',
    '先确认模块名与 scope 是否覆盖测试目录；模块内没有 Hypium 或 node:test 入口时，报告只能标记未验证。',
    'Confirm the module and scope cover the test directory; without a Hypium or node:test entry the report stays unverified.');
  if (failed) add('TEST-GUIDE-FAILED', 'action',
    '存在失败用例，先用窄 scope 精确复现',
    'A failing case exists; reproduce it alone with a narrow scope',
    '用最小 scope 或单用例参数重跑，确认失败是否稳定，再用报告中的文件与行定位。',
    'Re-run with the smallest scope or a single case to confirm the failure is stable, then locate it from the report.');
  if (coverageRequested && !hasCoverage) add('TEST-GUIDE-COVERAGE', 'action',
    '已请求覆盖率，但报告没有可用的 Istanbul 数据',
    'Coverage was requested but no usable Istanbul data was found',
    '核对覆盖率产物路径与格式；非 Istanbul 结构不会写入 quallens.tests/1，路径覆盖结论保持未验证。',
    'Check the coverage artifact path and format; non-Istanbul output is not written to quallens.tests/1 and path coverage stays unverified.');
  if (instrument) add('TEST-GUIDE-INSTRUMENT', 'info',
    '本次为设备测试',
    'This run used instrument tests',
    '需要已连接真机或模拟器；ASan 与覆盖率只在对应设备与工具链下有效，模拟器结果不能替代真机结论。',
    'A connected device or emulator is required; ASan and coverage only hold on the matching device and toolchain, and emulator results do not replace device evidence.');
  return items;
}

export function testGuidanceSources(): Record<string, TestGuidanceSource> {
  return structuredClone(sources);
}
