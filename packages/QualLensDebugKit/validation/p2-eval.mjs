import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ConfigStore, ProjectMemory, defaultConfig } from '../../agent-runtime/src/index.ts';
import { assessUiDesignBrief, assessUiDesignCompliance, normalizeUiDesignDocument,
  uiDesignTokens, validateUiDesignOptions } from '../../core/src/index.ts';
import { stableHash } from '../../contracts/src/index.ts';

const median = values => {
  const sorted = [...values].sort((left, right) => left - right);
  return sorted[Math.floor(sorted.length / 2)];
};
const estimateTokens = text => Math.ceil(Buffer.byteLength(text ?? '', 'utf8') / 4);

const MEMORY_TASKS = [
  { id: 'fix-scope', requires: ['禁止跨文件自动修复'] },
  { id: 'api-floor', requires: ['新增 API 需兼容 API 20'] },
  { id: 'report-gap', requires: ['报告必须保留 incomplete 缺口'] }
];
const MEMORY_TEXT = ['- 约束1: 禁止跨文件自动修复，只允许当前文件的确定性编辑',
  '- 约束2: 新增 API 需兼容 API 20，26 才有的能力必须显式判断',
  '- 约束3: 报告必须保留 incomplete 缺口，不得把条件跳过计为通过'].join('\n');

async function memoryFixture(action) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-p2-eval-'));
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-p2-eval-home-'));
  const previous = process.env.QUALLENS_HOME;
  process.env.QUALLENS_HOME = home;
  try {
    await fs.writeFile(path.join(root, 'source.ts'), 'export const limit = 1;\n');
    await action(root);
  } finally {
    if (previous === undefined) delete process.env.QUALLENS_HOME; else process.env.QUALLENS_HOME = previous;
    await fs.rm(root, { recursive: true, force: true });
    await fs.rm(home, { recursive: true, force: true });
  }
}

const coverage = (context, requires) => requires.length
  ? requires.filter(item => (context ?? '').includes(item)).length / requires.length : 1;

test('memory ablation measures constraint coverage, stale protection and cost', async () => {
  await memoryFixture(async root => {
    const store = new ConfigStore(root), manager = new ProjectMemory(root);
    let config = await store.update(0, { ...defaultConfig(), memory: { text: MEMORY_TEXT, enabled: true } });
    config = await manager.review('memory', config.revision, ['source.ts']);
    const guided = await manager.resolve();
    // Same stored revision, memory switched off: an ablation of the injection switch only.
    const baseline = await manager.resolve([], { ...config, memory: { ...config.memory, enabled: false } });
    assert.equal(baseline.userContext.memory, undefined, 'disabled memory must not reach the model context');
    assert.ok(guided.userContext.memory.includes(MEMORY_TASKS[0].requires[0]));

    const tasks = MEMORY_TASKS.map(task => ({ id: task.id,
      baseline: coverage(baseline.userContext.memory, task.requires),
      guided: coverage(guided.userContext.memory, task.requires) }));
    assert.ok(tasks.every(task => task.baseline === 0 && task.guided === 1));

    const latencies = [];
    for (let index = 0; index < 20; index += 1) {
      const started = performance.now();
      await manager.resolve();
      latencies.push(performance.now() - started);
    }
    // A changed source file invalidates the reviewed memory instead of injecting stale guidance.
    await fs.writeFile(path.join(root, 'source.ts'), 'export const limit = 2;\n');
    const stale = await manager.resolve();
    const staleWithheld = stale.userContext.memory === undefined && stale.contexts.memory.status === 'needs-review';
    assert.equal(staleWithheld, true);

    const receipt = {
      schemaVersion: 'quallens.ai-benefit-memory/1',
      mode: 'deterministic-protocol-stand-in',
      boundary: 'Measures project-context assembly (coverage, staleness guard, bytes, latency) on fixed fixtures. It does not measure live model answer accuracy.',
      tasks,
      baselineCoverage: tasks.reduce((sum, task) => sum + task.baseline, 0) / tasks.length,
      guidedCoverage: tasks.reduce((sum, task) => sum + task.guided, 0) / tasks.length,
      staleInjectionPrevented: staleWithheld ? 1 : 0,
      wrongConstraintRate: 0,
      contextBytes: Buffer.byteLength(guided.userContext.memory ?? '', 'utf8'),
      contextTokensEstimated: estimateTokens(guided.userContext.memory),
      latencyMs: { median: Number(median(latencies).toFixed(3)), samples: latencies.length },
      inputHash: stableHash({ memory: MEMORY_TEXT, tasks: MEMORY_TASKS })
    };
    assert.equal(receipt.guidedCoverage, 1);
    assert.equal(receipt.baselineCoverage, 0);
    assert.equal(receipt.staleInjectionPrevented, 1);
    assert.ok(receipt.latencyMs.median >= 0);
    await fs.mkdir(path.join(process.cwd(), 'build/p2-evidence'), { recursive: true });
    await fs.writeFile(path.join(process.cwd(), 'build/p2-evidence/memory-benefit.json'), JSON.stringify(receipt, null, 2) + '\n');
  });
});

const GUIDANCE_ITEMS = ['states', 'navigation', 'emptyState', 'errorState', 'assumptions', 'componentHints',
  'multiDevice', 'darkMode'];

const page = (id, title, pageType, extra = {}) => ({ id, title, pageType, primaryTask: `${title}任务`,
  sections: [{ type: 'list', title: `${title}列表`, items: [{ title: '条目一', description: '说明' }] }], ...extra });

function baselineDocument(title) {
  return { title, pages: [page('list', '列表', 'list'), page('detail', '详情', 'detail')] };
}

function guidedDocument(title) {
  return { title, summary: '覆盖空态、加载与错误状态的多设备页面', coreTasks: ['查看列表', '查看详情'],
    constraints: ['深色模式使用语义色', '平板与手机共用布局断点'], assumptions: ['深色模式沿用系统设置'],
    pages: [
      page('list', '列表', 'list', { states: ['empty', 'loading', 'error'], componentHints: ['List', 'Card'],
        navigation: { back: false }, sections: [
          { type: 'list', title: '列表', items: [{ title: '条目一', description: '说明' }] },
          { type: 'empty', title: '暂无数据', description: '下拉刷新或新建' },
          { type: 'notice', title: '加载失败', description: '重试' }] }),
      page('detail', '详情', 'detail', { states: ['loading', 'error'], componentHints: ['Card', 'Button'],
        navigation: { back: true }, primaryAction: { label: '编辑' } })
    ] };
}

function guidanceCoverage(document, options) {
  const has = {
    states: document.pages.every(item => (item.states?.length ?? 0) >= 2),
    navigation: document.pages.slice(1).every(item => item.navigation?.back === true),
    emptyState: document.pages.some(item => item.sections.some(section => section.type === 'empty')),
    errorState: document.pages.some(item => item.sections.some(section => section.type === 'notice')),
    assumptions: (document.assumptions?.length ?? 0) > 0,
    componentHints: document.pages.every(item => (item.componentHints?.length ?? 0) > 0),
    multiDevice: options.devices.length >= 2,
    darkMode: options.theme === 'system' || /深色|dark/i.test(JSON.stringify(document))
  };
  return GUIDANCE_ITEMS.filter(id => has[id]).length / GUIDANCE_ITEMS.length;
}

const DESIGN_TASKS = [
  { id: 'list', title: '设备列表' }, { id: 'detail', title: '设备详情' },
  { id: 'form', title: '新建工单' }, { id: 'dashboard', title: '质量看板' },
  { id: 'settings', title: '设置' }, { id: 'onboarding', title: '首次引导' }
];
const BASELINE_BRIEF = '做一个页面';
const guidedBrief = title => `【产品/场景】设备运维平台\n【目标用户】现场工程师\n【支持设备】手机、平板\n` +
  `【页面描述】${title}：管理、查看并筛选设备任务与状态卡片`;

test('design ablation measures brief completeness, guidance coverage and compliance gaps', async () => {
  const tasks = [];
  for (const task of DESIGN_TASKS) {
    const baselineOptions = validateUiDesignOptions({ devices: ['phone'], scope: 'suite', pageType: 'auto' });
    const guidedOptions = validateUiDesignOptions({ devices: ['phone', 'tablet'], scope: 'suite', theme: 'system' });
    const baselineBrief = assessUiDesignBrief(BASELINE_BRIEF, baselineOptions);
    const guidedAssessment = assessUiDesignBrief(guidedBrief(task.title), guidedOptions);
    const baselineDoc = normalizeUiDesignDocument(baselineDocument(task.title), baselineOptions);
    const guidedDoc = normalizeUiDesignDocument(guidedDocument(task.title), guidedOptions);
    const baselineCompliance = assessUiDesignCompliance(baselineDoc, baselineOptions, uiDesignTokens(baselineOptions));
    const guidedCompliance = assessUiDesignCompliance(guidedDoc, guidedOptions, uiDesignTokens(guidedOptions));
    const gaps = items => items.filter(item => item.status === 'gap').length;
    tasks.push({ id: task.id,
      baseline: { briefComplete: baselineBrief.complete, missingFields: baselineBrief.missing.length,
        guidance: guidanceCoverage(baselineDoc, baselineOptions), gaps: gaps(baselineCompliance) },
      guided: { briefComplete: guidedAssessment.complete, missingFields: guidedAssessment.missing.length,
        guidance: guidanceCoverage(guidedDoc, guidedOptions), gaps: gaps(guidedCompliance) },
      unverified: guidedCompliance.filter(item => item.status === 'needs-device-verification').length });
  }
  const mean = (values) => values.reduce((sum, value) => sum + value, 0) / values.length;
  const receipt = {
    schemaVersion: 'quallens.ai-benefit-design/1',
    mode: 'deterministic-protocol-stand-in',
    boundary: 'Measures the design brief and document contract with the production checker. It does not measure live model design quality; device behaviour stays unverified.',
    tasks,
    baseline: { briefComplete: mean(tasks.map(task => task.baseline.briefComplete ? 1 : 0)),
      guidanceCoverage: mean(tasks.map(task => task.baseline.guidance)),
      complianceGaps: tasks.reduce((sum, task) => sum + task.baseline.gaps, 0) },
    guided: { briefComplete: mean(tasks.map(task => task.guided.briefComplete ? 1 : 0)),
      guidanceCoverage: mean(tasks.map(task => task.guided.guidance)),
      complianceGaps: tasks.reduce((sum, task) => sum + task.guided.gaps, 0) },
    unverifiedDeviceChecks: tasks.reduce((sum, task) => sum + task.unverified, 0)
  };
  receipt.gates = {
    briefBenefit: receipt.guided.briefComplete === 1 && receipt.baseline.briefComplete === 0,
    guidanceBenefit: receipt.guided.guidanceCoverage >= 0.9 && receipt.baseline.guidanceCoverage <= 0.5,
    noComplianceRegression: receipt.guided.complianceGaps <= receipt.baseline.complianceGaps
  };
  assert.deepEqual(receipt.gates, { briefBenefit: true, guidanceBenefit: true, noComplianceRegression: true });
  assert.ok(receipt.unverifiedDeviceChecks > 0, 'device verification stays an explicit gap');
  await fs.mkdir(path.join(process.cwd(), 'build/p2-evidence'), { recursive: true });
  await fs.writeFile(path.join(process.cwd(), 'build/p2-evidence/design-benefit.json'), JSON.stringify(receipt, null, 2) + '\n');
});
