import nodeTest from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { PassThrough } from 'node:stream';
import { execFileSync, spawnSync } from 'node:child_process';
import { buildCommand, quotePosix, quotePowerShell } from '../../dsh-plugin/src/shell.ts';
import { findProjectRoot } from '../../dsh-plugin/src/project.ts';
import { envelopeFromTerminal, normalizeAppGallery, normalizeAssets, normalizeCheck, normalizeDeep, normalizeDesignReview,
  normalizeDevice, normalizeDiagnose, normalizeGovern, normalizeHeavy, normalizeQuery, normalizeScan, normalizeStatus,
  normalizeUiDesign, normalizePreflight, normalizeDesignEvidence, normalizeSkillPreflight, normalizeFaultPreflight,
  normalizeTask, redactText, renderResult, stripAnsi } from '../../dsh-plugin/src/normalize.ts';
import { writeResultArtifact } from '../../dsh-plugin/src/artifacts.ts';
import { cardMeta, cardIntent } from '../../dsh-plugin/src/card.ts';
import { readCards, recordResult, subscribe } from '../../dsh-plugin/src/client/store.ts';
import { RESULT_OPERATIONS } from '../../dsh-plugin/src/operations.ts';
import { diffCards } from '../../dsh-plugin/src/client/diff.ts';
import * as reportView from '../../dsh-plugin/src/client/diff.ts';
import * as reportPreview from '../../dsh-plugin/src/client/report.ts';
const { prefersBrowserPreview, reportUrl } = reportPreview;
import { registerResultRoutes } from '../../dsh-plugin/src/routes.ts';
import { queryArguments, requireCliValue } from '../../dsh-plugin/src/query-arguments.ts';
import { createHash } from 'node:crypto';
import { docsSiteBrowser } from '../../core/src/docs-site-browser.ts';
import { PREVIEW_INTERACTIONS } from '../../core/src/ui-design/preview.ts';
import { parseArguments } from '../../cli/src/arguments.ts';
import { decorate as decorateCliResult } from '../../cli/src/report.ts';
import { projectTaskReport } from '../../core/src/task-spec.ts';
import { discoverParser } from '../../core/src/parser.ts';
import { scanActionSummary } from '../../core/src/quality-actions.ts';
import { isTestPath } from '../../core/src/test-files.ts';
import { isExcludedPath, readQualityExclude } from '../../core/src/quality-exclude.ts';
import { fetchProjectContext, hydrateFromCache, hydrateResults } from '../../dsh-plugin/src/client/results.ts';
import { copyText } from '../../dsh-plugin/src/client/receipt.ts';
import { workspaceRootOf } from '../../dsh-plugin/src/client/workspace.ts';
import { openQualLensPanel } from '../../dsh-plugin/src/client/sidebar.ts';
import { actionPrompt, appGalleryCapturePrompt, appGalleryPrompt, appGalleryRulesPrompt, assetsCapturePosterPrompt, dispatch,
  assetsPosterPrompt, assetsValidatePrompt, designBriefPrompt, designReviewPrompt, devicePrompt } from '../../dsh-plugin/src/client/dispatch.ts';
import { en, zh } from '../../dsh-plugin/src/client/locale.ts';
import { defineTool } from '../../dsh-plugin/src/schema.ts';
import { apply as registerQualLensTools, registerLocalCommand } from '../../dsh-plugin/src/tools.ts';
import { isSupportedCliVersion, MAX_CLI_VERSION_EXCLUSIVE, MIN_CLI_VERSION } from '../../dsh-plugin/src/version.ts';
import * as normalization from '../../dsh-plugin/src/normalize.ts';
import * as instructions from '../../dsh-plugin/src/client/dispatch.ts';

const test = nodeTest;

test('19 个 DSH 工具可使用桌面版注册器的 schema 子集，运行时仍拒绝越界事实', async () => {
  const allowed = new Set(['type','oneOf','properties','required','additionalProperties','items','enum','const',
    'description','title','default','examples']);
  const check = (schema, where) => {
    for (const key of Object.keys(schema)) assert.ok(allowed.has(key), where + '.' + key);
    for (const [key, child] of Object.entries(schema.properties ?? {})) check(child, where + '.' + key);
    if (schema.items) check(schema.items, where + '[]');
  };
  const tools = [];
  registerQualLensTools({ tools: { register: tool => tools.push(tool) } });
  assert.equal(tools.length, 19);
  for (const tool of tools) { check(tool.parameters, tool.name); check(tool.output.schema, tool.name); }
  const device = tools.find(tool => tool.name === 'quallens_device');
  await assert.rejects(device.execute({action:'capture',labels:Array(9).fill('sample')}, {}),
    /arguments\.labels: maxItems/);
  for (const facts of [{total:-1}, {evidenceGaps:Array(9).fill('x')}, {evidenceGaps:['x'.repeat(501)]}, {comparisonKey:'invalid'}]) {
    const reply = await returnScanThroughHost({summary:'scan'}, value => ({...value, facts:{coverage:'unknown',...facts}}));
    assert.equal(reply.isError, true);
  }
});

test('本地命令只允许状态和扫描，转交原始 Agent 与取消信号', async () => {
  let command, seen;
  const exec = {agent:{id:'fixture'},signal:new AbortController().signal,commandId:'fixture',rawInput:'scan'};
  registerLocalCommand({get:()=>({register:c=>{command=c;}}),tools:{execute:async batch=>{
    seen=batch;
    return {results:[{result:{isError:false,value:{operation:'scan',status:'completed',code:'OK',
      project:{root:'/work'},summary:'已扫描',counts:{},findings:[],coverage:[],gaps:[],artifacts:[],items:[],details:{}}}}]};
  }}});
  assert.equal((await command.handler(exec)).kind,'success');
  assert.equal(seen.agent,exec.agent); assert.equal(seen.signal,exec.signal);
  assert.deepEqual(seen.calls.map(c=>[c.name,JSON.parse(c.arguments)]),[['quallens_scan',{scope:'project'}]]);
  seen=undefined;
  assert.equal((await command.handler({...exec,rawInput:'device'})).kind,'error');
  assert.equal(seen,undefined);
});

test('旧工程快照不能移除新操作，最新空集清理恢复项并保留实时卡片', async t => {
  const root='/race/new', oldFetch=globalThis.fetch, storage=new Map(), pending=Promise.withResolvers();
  const original=Object.getOwnPropertyDescriptor(globalThis,'localStorage');
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v)}});
  t.after(()=>{globalThis.fetch=oldFetch;if(original) Object.defineProperty(globalThis,'localStorage',original);else delete globalThis.localStorage;});
  const entry=op=>({op,updatedAt:'2026-12-23T10:00:00Z',card:{v:1,op,status:'completed',summary:op,project:{root}}});
  const reply=results=>({ok:true,json:async()=>({ok:true,root,results})});
  globalThis.fetch=()=>pending.promise;
  const slow=hydrateResults('earlier',root);
  globalThis.fetch=async()=>reply([entry('scan'),entry('design_review')]);
  await hydrateResults('later',root);
  pending.resolve(reply([entry('scan')]));
  assert.equal(await slow,0); assert.equal(hydrateFromCache('next',root),2);
  recordResult('next',entry('check').card);
  globalThis.fetch=async()=>reply([]);
  await hydrateResults('next',root);
  assert.deepEqual(readCards('next',root).order,['check']);
  assert.equal(hydrateFromCache('after-empty',root),0);
  for(let i=0;i<1000;i++)recordResult('bounded-'+i,entry('scan').card);
  assert.ok(Array.from({length:1000},(_,i)=>readCards('bounded-'+i,root).order.length).reduce((a,b)=>a+b,0)<=64);
});

test('crash comparison exposes only bounded aggregates and a valid report ID', () => {
  assert.ok(RESULT_OPERATIONS.includes('crash_compare'));
  const reportId = '2d952806-d5aa-4a9e-b590-8762aa73ae9e';
  const sentinel = 'RAW_COMPARISON_MUST_STAY_LOCAL';
  const envelope = { schemaVersion: '1.0', status: 'incomplete', code: 'INCOMPLETE', missing: [sentinel],
    data: { schemaVersion: 'quallens.crash-comparison/1', status: 'incomplete', reportId, cases: [sentinel],
      summary: { samples: 2, modelStatuses: { completed: 1, unavailable: 1, [sentinel]: 99 },
        timing: { additional: { samples: 1, p95Ms: 16, extra: sentinel } } } } };
  const compact = normalization.normalizeCrashCompare(envelope);
  assert.equal(compact.status, 'incomplete');
  assert.equal(compact.details.reportId, reportId);
  assert.equal(compact.counts.samples, 2);
  assert.doesNotMatch(JSON.stringify(compact), new RegExp(sentinel));
  const failed = normalization.normalizeCrashCompare({ ...envelope, status: 'failed', code: sentinel, data: null });
  assert.equal(failed.status, 'failed');
  assert.doesNotMatch(JSON.stringify(failed), new RegExp(sentinel));
});

async function returnScanThroughHost(report, alter = value => value) {
  // 用 DSH SDK 本身的执行管线校验注册后的工具输出，测试不实现第二套校验器。
  const requireFromPlugin = createRequire(path.resolve('packages/dsh-plugin/package.json'));
  const sdkPath = requireFromPlugin.resolve('@deepseek-ai/dsh-tools/pipeline');
  const { ToolExecutionPipeline } = await import(pathToFileURL(sdkPath).href);
  const definitions = new Map();
  const context = {
    tools: { register: tool => definitions.set(tool.name, tool), checkGuards: () => undefined },
    waterfall: (...args) => args.at(-1)(),
    events: { dispatch: () => [] },
    quallens: { scan: args => alter(normalizeScan({
      schemaVersion: '1.0', status: 'completed', code: 'OK',
      data: { data: { status: 'completed', findings: [], missing: [], errors: [], report } },
    }, { root: '/demo', maxFindings: 5, scope: args.scope })) },
  };
  registerQualLensTools(context);
  const name = 'quallens_scan';
  const pipeline = new ToolExecutionPipeline(context, { get: key => definitions.get(key) });
  const preparation = await pipeline.prepare({ callId: 'scan-schema', name,
    arguments: { scope: 'file', file: 'Index.ets' }, signal: new AbortController().signal });
  assert.equal(preparation.kind, 'dispatch');
  return pipeline.complete(preparation.exec, await pipeline.dispatch(preparation.exec));
}

test('DSH 宿主接受含空时间线的单文件扫描结果', async () => {
  const result = await returnScanThroughHost({ summary: '单文件扫描完成' });
  assert.equal(result.isError, false, result.error?.message);
  assert.deepEqual(result.value.timeline, []);
  assert.equal(result.value.stages, undefined);
  assert.match(result.content[0].text, /单文件扫描完成/);
});

test('DSH 宿主保留扫描证据时间线与验证阶段', async () => {
  const ref = { id: 'source:example', source: 'Index.ets', kind: 'file' };
  const step = { id: 'scope', kind: 'scope', status: 'done', count: 1, total: 1, refs: [ref] };
  const stage = { id: 'verify', status: 'skipped', detail: 'not-run' };
  const result = await returnScanThroughHost({ summary: '扫描完成', timeline: { steps: [step] }, stages: [stage] });
  assert.equal(result.isError, false, result.error?.message);
  assert.deepEqual(result.value.timeline, [step]);
  assert.deepEqual(result.value.stages, [stage]);
  assert.deepEqual(result.meta.timeline[0].refs, [ref]);
  assert.match(result.content[0].text, /阶段：verify 跳过/);
});

test('DSH 宿主继续拒绝扫描结果中未声明的字段和无效证据类型', async () => {
  const report = { summary: '扫描完成', timeline: { steps: [
    { id: 'scope', kind: 'scope', status: 'done', count: 1, refs: [{ id: 'source:a', source: 'Index.ets', kind: 'file' }] },
  ] } };
  const result = await returnScanThroughHost(report, value => ({ ...value, unknown: true,
    timeline: value.timeline.map(step => ({ ...step, refs: step.refs.map(ref => ({ ...ref, kind: 'unknown' })) })),
  }));
  assert.equal(result.isError, true);
  assert.match(result.error.message, /value\.unknown.*additionalProperties: false/);
  assert.match(result.error.message, /value\.timeline\[0\]\.refs\[0\]\.kind/);
});

test('DSH panel launcher resolves a non-injected right sidebar and reports a refused open', async () => {
  const opened = [];
  const host = { get(service) {
    assert.equal(service, 'sidebarRight');
    return { openTab(kind) { opened.push(kind); } };
  } };
  assert.equal(await openQualLensPanel(host), true);
  assert.deepEqual(opened, ['quallens.dashboard']);
  assert.equal(await openQualLensPanel({ get: () => ({ openTab: () => false }) }), false);
  assert.equal(await openQualLensPanel({}), false);
});

test('DSH panel launcher waits for an asynchronous refusal and handles a disconnected host', async () => {
  assert.equal(await openQualLensPanel({ sidebarRight: { openTab: async () => false } }), false);
  assert.equal(await openQualLensPanel({ sidebarRight: { openTab: async () => {
    throw new Error('disconnected');
  } } }), false);
});

test('local defineTool converts the parameter DSL without a host peer import', () => {
  const tool = defineTool({
    name: 'sample', description: 'sample', parameters: {
      text: { type: 'string', required: true },
      items: { type: 'array', items: { type: 'string' } },
      mode: { type: 'string', enum: ['a', 'b'] },
    },
    output: { schema: { type: 'object', properties: { ok: { type: 'boolean', required: true } } }, render: () => [] },
    execute: () => ({ data: {} }),
  });
  assert.equal(tool.parameters.type, 'object');
  assert.deepEqual(tool.parameters.required, ['text']);
  assert.equal(tool.parameters.properties.items.type, 'array');
  assert.equal(tool.parameters.properties.mode.enum[0], 'a');
  assert.deepEqual(tool.output.schema.required, ['ok']);
});

test('DSH CLI compatibility window accepts current releases and rejects stale or next minor', () => {
  for (const version of ['0.2.0', '0.2.9', '0.5.0', '0.6.0', '0.7.0', '0.7.1', '0.8.0', '0.8.1'])
    assert.equal(isSupportedCliVersion(version), true, `${version} should be supported`);
  for (const version of ['0.1.9', '0.9.0', '1.0.0', '0.6', 'bad'])
    assert.equal(isSupportedCliVersion(version), false, `${version} should be rejected`);
  assert.equal(MIN_CLI_VERSION, '0.2.0');
  assert.equal(MAX_CLI_VERSION_EXCLUSIVE, '0.9.0');
});

test('DSH normalize keeps scan evidence bounded and separates gaps', () => {
  const envelope = {
    schemaVersion: '1.0', status: 'incomplete', code: 'INCOMPLETE', missing: [],
    data: { data: {
      status: 'incomplete',
      findings: [{ id: 'f1', ruleId: 'ARK-1', severity: 'high', confidence: 1,
        file: 'entry/src/main/ets/pages/Index.ets', range: { start: 10, end: 12 },
        message: 'Avoid this', suggestion: 'Use that' }],
      missing: ['missing SDK declaration'],
      errors: [],
      data: { excluded: { test: 2, configured: 3, reasons: [{ pattern: '**/*LabExamples.ets', reason: 'FaultLab 对照页', count: 3 }] } },
      report: {
        summary: '静态扫描不完整',
        coverage: [{ id: 'scan', label: '静态扫描', status: 'partial', checkedFiles: 1, totalFiles: 2, missing: ['a'] }],
        coverageSummary: { checked: 1, total: 2, missing: 1 },
        verification: { status: 'not-run' },
        gaps: [{ text: 'one file skipped' }],
      },
    } },
  };
  const result = normalizeScan(envelope, { root: '/project', maxFindings: 20 });
  assert.equal(result.status, 'incomplete');
  assert.equal(result.findings.length, 1);
  assert.equal(result.findings[0].rangeStart, 10);
  assert.equal(result.counts.findings, 1);
  assert.equal(result.counts.checked, 1);
  assert.equal(result.counts.excludedConfigured, 3);
  assert.equal(result.coverage[0].status, 'partial');
  assert.equal(cardMeta(result).excluded?.configured, 3);
  assert.ok(result.gaps.some(gap => gap.includes('missing SDK')));
  assert.ok(result.gaps.some(gap => gap.includes('one file skipped')));
  assert.ok(renderResult(result).length < 12000);
});

test('DSH tool cards project complete small edit fragments with no executable offsets', () => {
  const file = 'entry/src/main/ets/Index.ets';
  const finding = (ruleId, edits, fixCapability = 'safe-local') => ({
    ruleId, file, severity: 'low', fixCapability, fixPlan: { file, edits },
  });
  const result = normalizeScan({ schemaVersion: '1.0', status: 'completed', code: 'OK', missing: [],
    data: { data: { status: 'completed', findings: [
      finding('small', [{ start: 32, expectedText: '  .width(12)', newText: '' },
        { start: 60, expectedText: '', newText: '  .width(18)' }]),
      finding('large', [{ expectedText: '', newText: 'a'.repeat(400) }]),
      finding('manual', [{ expectedText: 'old', newText: 'new' }], 'manual'),
    ] } } }, { root: '/project', maxFindings: 10 });
  const findings = cardMeta(result).findings;
  assert.equal(findings[0].diffFragment, '@@ 1 @@\n-  .width(12)\n@@ 2 @@\n+  .width(18)');
  assert.equal(findings[1].diffFragment, undefined);
  assert.equal(findings[2].diffFragment, undefined);
});

test('DSH cards keep the bounded reading path and drop unknown steps', () => {
  const envelope = { schemaVersion: '1.0', status: 'incomplete', code: 'INCOMPLETE', data: { data: {
    status: 'incomplete', findings: [], missing: ['gap'], errors: [],
    report: { summary: 'static scan', coverage: [], gaps: [], verification: { status: 'not-run' },
      timeline: { schemaVersion: 'quallens.report-timeline/1', steps: [
        { id: 'scope', kind: 'scope', status: 'done', count: 3, refs: [] },
        { id: 'findings', kind: 'findings', status: 'warn', count: 2, refs: [
          { id: 'source:a', source: 'entry/src/main/ets/Index.ets', kind: 'file' },
          { id: 'source:b', source: 'SDK/ets/common.d.ts', kind: 'sdk' }] },
        { id: 'invented', kind: 'invented', status: 'done', count: 1, refs: [] },
        { id: 'bad-status', kind: 'gaps', status: 'unknown', count: 1, refs: [] }] } },
  } } };
  const result = normalizeScan(envelope, { root: '/project', maxFindings: 5 });
  assert.deepEqual(result.timeline?.map(step => step.kind), ['scope', 'findings']);
  assert.equal(result.timeline?.[1].refs.length, 2);
  const card = cardMeta(result);
  assert.deepEqual(card.timeline?.map(step => step.kind), ['scope', 'findings']);
  assert.equal(card.timeline?.[1].refs[0].source, 'entry/src/main/ets/Index.ets');
  assert.ok(JSON.stringify(card).length < 20000, 'timeline stays inside the bounded card payload');
});

test('DSH result notifications coalesce without losing the latest snapshot', async () => {
  const card = op => ({ v: 1, op, status: 'completed', code: 'OK', summary: op });
  const seen = [];
  const off = subscribe(() => seen.push(readCards('session-coalesce').version));
  try {
    recordResult('session-coalesce', card('scan'));
    recordResult('session-coalesce', card('diagnose'));
    assert.equal(readCards('session-coalesce').byOp.size, 2, 'the snapshot updates synchronously');
    await new Promise(resolve => setTimeout(resolve, 40));
    assert.ok(seen.length >= 1, 'a listener is notified after the burst');
    assert.equal(seen.at(-1), readCards('session-coalesce').version, 'the notification carries the latest version');
  } finally { off(); }
});

test('DSH normalize diagnosis, governance and deep results keep coverage and gaps', () => {
  const diagnosis = normalizeDiagnose({ schemaVersion: '1.0', status: 'incomplete', code: 'INCOMPLETE', data: { data: {
    status: 'incomplete', modelPolicy: 'none', policy: 'deterministic-only/1', product: 'default',
    findings: [{ id: 'f1', ruleId: 'ARK-1', severity: 'medium', file: 'entry/src/main/ets/pages/Index.ets', message: 'm' }],
    missing: ['missing parser'], errors: [],
    coverage: [{ id: 'scan', title: '静态质量扫描', status: 'completed', missing: [] },
      { id: 'deep', title: '深度分析', status: 'skipped', missing: [] }],
    truncation: { findings: 0, evidence: 0, evidenceChars: 0 },
    report: { summary: '聚合诊断 · incomplete', gaps: [{ text: 'gap one' }], verification: { status: 'not-run' } },
  } }, missing: [] }, { root: '/project', maxFindings: 20 });
  assert.equal(diagnosis.operation, 'diagnose');
  assert.equal(diagnosis.status, 'incomplete');
  assert.equal(diagnosis.counts.checks, 2);
  assert.equal(diagnosis.counts.checked, 1);
  assert.equal(diagnosis.counts.skipped, 1);
  assert.ok(diagnosis.gaps.some(gap => gap.includes('missing parser')));
  assert.ok(renderResult(diagnosis).includes('检查：1/2'));

  const govern = normalizeGovern({ schemaVersion: '1.0', status: 'completed', code: 'OK', data: { data: {
    status: 'completed', runId: 'run-1', taskType: 'governance', inputHash: 'a'.repeat(64),
    findings: [], missing: [], errors: [], scope: ['entry/src/main/ets/pages/Index.ets'],
    data: { operation: 'dependencies' },
  } }, missing: [] }, { root: '/project', operation: 'dependencies', maxFindings: 20 });
  assert.equal(govern.operation, 'govern');
  assert.equal(govern.coverage[0].checked, 1);
  assert.equal(govern.details.operation, 'dependencies');

  const deep = normalizeDeep({ schemaVersion: '1.0', status: 'completed', code: 'OK', data: { data: {
    status: 'completed', runId: 'run-2', taskType: 'deep', findings: [], missing: [], errors: [],
    scope: [], data: { operation: 'heap', summary: 'heap summary', sections: [{ title: 'top', rows: [['a']] }] },
  } }, missing: [] }, { root: '/project', operation: 'heap', maxFindings: 20 });
  assert.equal(deep.operation, 'deep');
  assert.equal(deep.summary, 'heap summary');
  assert.equal(deep.details.operation, 'heap');
  assert.ok(deep.details.data);
});

test('DSH diagnosis retains fault call-site and conditional repair without calling it verified', () => {
  const result = normalizeDiagnose({ schemaVersion: '1.0', status: 'completed', code: 'OK', data: { data: {
    status: 'completed', coverage: [{ id: 'crash', status: 'completed', summary: {
      assurance: 'classified', location: { triggerSite: { file: 'entry/src/main/ets/Index.ets', line: 42 } },
      evidenceSupplement: { kind: 'js-source-map', status: 'accepted',
        inputs: [{ path: 'diagnostics/entry.map' }], afterSite: { file: 'entry/src/main/ets/Index.ets', line: 42 } },
      repairPlan: { status: 'conditional', verification: 'not-run', missing: [], options: [
        { when: '回调可选', action: '按契约处理空值', verify: '复跑空值和合法回调' }
      ] }
    } }]
  } }, missing: [] }, { root: '/project', maxFindings: 20 });
  assert.equal(result.details.fault.repairPlan.verification, 'not-run');
  assert.match(renderResult(result), /Index\.ets:42[\s\S]*回调可选[\s\S]*复跑空值和合法回调/);
  assert.match(renderResult(result), /源码映射补证：已采用[\s\S]*diagnostics\/entry\.map[\s\S]*待补证 → .*Index\.ets:42/);
});

test('DSH shows static and device rescan stages separately with receipt counts', () => {
  const result = normalizeDiagnose({ schemaVersion: '1.0', status: 'completed', code: 'OK', data: { data: {
    status: 'completed', coverage: [{ id: 'crash', status: 'completed', summary: {
      assurance: 'classified', location: { triggerSite: { file: 'entry/src/main/ets/Index.ets', line: 42 } },
      repairPlan: { status: 'conditional', verification: 'not-run', missing: [], options: [
        { when: '回调可选', action: '按契约处理空值', verify: '复跑空值和合法回调' }
      ], verificationStages: { staticRescan: 'attached', deviceRetest: 'not-run' } },
      staticRescan: { status: 'attached', ruleId: 'ARKUI-DUPLICATE-ATTRIBUTE',
        file: 'entry/src/main/ets/Index.ets', outcome: 'reported-cleared', beforeRuleCount: 1, afterRuleCount: 0 }
    } }]
  } }, missing: [] }, { root: '/project', maxFindings: 20 });
  const text = renderResult(result);
  assert.match(text, /静态规则复扫：已关联回执（规则 ARKUI-DUPLICATE-ATTRIBUTE；修复前 1 → 修复后 0，未独立验证）/);
  assert.match(text, /设备复测：未执行/);
  assert.doesNotMatch(text, /静态规则复扫：未执行/);
});

test('DSH distinguishes source references and caller context from business positions', () => {
  for (const [field, label] of [['sourceReference', '故障线程源码参考'], ['callerContext', '调用上下文']]) {
    const result = normalizeDiagnose({ schemaVersion: '1.0', status: 'incomplete', code: 'INCOMPLETE', data: { data: {
      status: 'incomplete', coverage: [{ id: 'crash', status: 'incomplete', summary: {
        assurance: 'classified', location: { [field]: { file: 'entry/src/main/ets/Example.ets', line: 21, column: 4 } },
        freezeSupplement: { status: 'rejected', reason: field === 'sourceReference' ? 'no-new-sample' : 'sample-limit',
          input: { path: 'duplicate.log' }, buildId: 'build-recorded', buildOrigin: 'original-log',
          buildProof: { path: 'rejected-proof.json' },
          originalSamples: [{ at: '2026-11-30T12:00:03.000Z', line: 100, topFrame: '#00 at block' }],
          before: { sampleCount: 1 }, after: { sampleCount: 1, comparison: 'unavailable' } },
        repairPlan: { status: 'needs-evidence', options: [] }
      } }]
    } }, missing: [] }, { root: '/project', maxFindings: 20 });
    const text = renderResult(result);
    assert.match(text, new RegExp(`${label}.*Example\\.ets:21:4`));
    assert.match(text, /业务调用线索：待补证/);
    assert.match(text, /Freeze 同期采样补证：未采用 · 1 → 1 · 不可比较/);
    assert.match(text, /原件采样：2026-11-30T12:00:03\.000Z · L100/);
    assert.doesNotMatch(text, /采用附件：duplicate\.log/);
    assert.match(text, /原日志记录的构建标识：build-recorded/);
    assert.doesNotMatch(text, /凭据：rejected-proof\.json/);
    if (field === 'callerContext') assert.match(text, /采样解析达到上限/);
    result.details.fault.freezeSupplement.reason = 'original-sample-limit';
    assert.match(renderResult(result), /原日志采样解析达到上限。请重新导入/);
    result.details.fault.freezeSupplement.reason = 'original-sample-conflict';
    assert.match(renderResult(result), /原日志.*相同采样时刻.*重新导入/);
    result.details.fault.freezeSupplement.reason = 'sample-conflict';
    assert.match(renderResult(result), /附件.*同期栈冲突.*另选/);
  }
});

test('DSH normalize query handles array and object payloads', () => {
  const search = normalizeQuery({ schemaVersion: '1.0', status: 'completed', code: 'OK', data: { data: [
    { id: 'kbdoc-1', title: 'State management', source: 'official', score: 0.9, snippet: 'Use V2.' },
  ] }, missing: [] }, { kind: 'docs', action: 'search' });
  assert.equal(search.items.length, 1);
  assert.equal(search.items[0].id, 'kbdoc-1');
  assert.equal(search.counts.total, 1);
  const read = normalizeQuery({ schemaVersion: '1.0', status: 'completed', code: 'OK', data: { data: {
    id: 'kbdoc-1', title: 'State management', text: 'Body', sourceHash: 'a'.repeat(64),
  } }, missing: [] }, { kind: 'docs', action: 'read' });
  assert.equal(read.text, 'Body');
  assert.equal(read.details.sourceHash, 'a'.repeat(64));
});

test('DSH status maps project context and missing markers', () => {
  const ready = normalizeStatus({
    version: { schemaVersion: '1.0', status: 'completed', code: 'OK', data: { version: '0.2.2' }, missing: [] },
    project: { schemaVersion: '1.0', status: 'completed', code: 'OK', data: {
      status: 'ready', products: [{ name: 'default', targetApi: 26 }],
      modules: [{ name: 'entry', path: 'entry', type: 'entry' }], missing: [], errors: [],
    }, missing: [] },
    root: '/project',
  });
  assert.equal(ready.status, 'completed');
  assert.equal(ready.project.products[0].name, 'default');
  const missing = normalizeStatus({
    version: { schemaVersion: '1.0', status: 'completed', code: 'OK', data: { version: '0.2.2' }, missing: [] },
    gap: '未找到 HarmonyOS 工程标记',
  });
  assert.equal(missing.status, 'incomplete');
  assert.ok(missing.gaps.some(gap => gap.includes('HarmonyOS')));
});

test('DSH artifact writer keeps normalized results under the project root', async () => {
  const result = normalizeScan({ schemaVersion: '1.0', status: 'completed', code: 'OK', data: { data: { status: 'completed', findings: [], missing: [], errors: [] } }, missing: [] }, { root: '/project', maxFindings: 20 });
  const writes = [];
  const fakeFs = {
    resolve: async (value, options) => ({ displayPath: value.startsWith('/') ? value : `${options?.cwd}/${value}`, targetKey: value }),
    contains: () => true,
    writeText: async (_target, content) => { writes.push(content); },
    stat: async () => ({ size: 123 }),
  };
  const written = await writeResultArtifact(result, { fs: fakeFs, root: '/project', operation: 'scan', maxBytes: 1024 * 1024, signal: new AbortController().signal });
  assert.equal(written.error, undefined);
  assert.equal(written.result.artifacts.length, 1);
  assert.equal(written.result.artifacts[0].path, '/project/.quallens/dsh/results/scan.json');
  assert.equal(writes.length, 1);
  assert.ok(writes[0].includes('quallens.dsh-result/1.0'));
});

test('DSH shell quoting and project root discovery', async () => {
  assert.equal(quotePosix("a'b"), "'a'\\''b'");
  assert.equal(quotePowerShell("a'b"), "'a''b'");
  assert.match(buildCommand(['/a b', "x'y"], 'darwin'), /'\/a b' 'x'\\''y'/);
  assert.equal(buildCommand(['C:\\Program Files\\node.exe', "a'b"], 'win32'), "& 'C:\\Program Files\\node.exe' 'a''b'");
  const files = new Set(['/p/build-profile.json5', '/p/oh-package.json5', '/p/hvigorfile.ts']);
  const root = await findProjectRoot('/p/sub', async candidate => files.has(candidate));
  assert.equal(root, '/p');
  assert.equal(await findProjectRoot('/p/sub', async () => false), undefined);
  assert.equal(redactText('apiKey=secret123'), 'apiKey=[redacted]');
});

test('DSH design review keeps audit coverage, artifacts and the runtime boundary', () => {
  const result = normalizeDesignReview({ schemaVersion: '1.0', status: 'completed', code: 'OK', data: {
    runId: 'run-1', taskType: 'design-review', status: 'completed', summary: '设计审阅 · 2 个页面',
    findings: [{ id: 'f1', ruleId: 'DESIGN-SAFE-AREA', severity: 'medium', file: 'entry/src/main/ets/pages/Index.ets', message: 'safe area' }],
    missing: [], exported: [],
    profile: { product: 'default', devices: ['phone'], pages: [{ title: 'Index' }], components: ['Button'], visualSystem: { colors: ['#fff'] } },
    audit: { checkedFiles: 3, dimensions: [{ id: 'layout', status: 'checked' }], summary: { high: 0, medium: 1 },
      groups: [{ ruleId: 'DESIGN-SAFE-AREA', count: 1 }], recommendations: ['fix'], missing: [], coverage: [{ id: 'layout', label: '布局', status: 'checked' }],
      verification: { status: 'not-run' } },
    theme: { baseColors: 1 }, artifactsRoot: '.quallens/artifacts/design-review/run-1',
    artifacts: [{ role: 'html', path: '.quallens/artifacts/design-review/run-1/design-review.html', contentHash: 'a'.repeat(64), bytes: 1200 }],
  } }, { root: '/project', maxFindings: 20 });
  assert.equal(result.operation, 'design_review');
  assert.equal(result.project.product, 'default');
  assert.equal(result.counts.groups, 1);
  assert.equal(result.artifacts.length, 1);
  assert.equal(result.artifacts[0].role, 'report');
  assert.equal(result.coverage[0].status, 'checked');
  assert.ok(result.nextActions[0].includes('真机'));
  assert.ok(renderResult(result).includes('design_review'));
});

test('DSH AppGallery check separates the run wrapper, exports and the approval boundary', () => {
  const run = {
    runId: 'run-2', taskType: 'appgallery', status: 'completed', findings: [
      { id: 'f1', ruleId: 'AG-PR-02', severity: 'high', file: 'entry/src/main/module.json5', message: 'permission' }],
    missing: [], errors: [],
    data: { summary: { high: 1, manual: 2, blockers: 1, materialGaps: 1 }, review: { state: 'needs-fix', groups: { fix: [{ ruleId: 'AG-PR-02' }], manual: [] } },
      scanScope: ['entry/src/main/module.json5'], ai: { status: 'none' } },
    report: { summary: '上架预检 · completed', gaps: [{ text: 'material gap' }], coverage: [{ id: 'privacy', label: '隐私', status: 'partial' }] },
  };
  const result = normalizeAppGallery({ schemaVersion: '1.0', status: 'completed', code: 'OK', data: {
    callId: 'call-1', toolId: 'appgallery.check', status: 'completed', data: run, exported: ['reports/appgallery.md'],
    artifacts: [{ path: '.quallens/agent/artifacts/report.json', contentHash: 'b'.repeat(64) }],
  } }, { root: '/project', action: 'check', maxFindings: 20 });
  assert.equal(result.operation, 'appgallery');
  assert.equal(result.counts.high, 1);
  assert.equal(result.details.review, 'needs-fix');
  assert.equal(result.details.ai, 'none');
  assert.equal(result.artifacts.length, 2);
  assert.equal(result.details.exported, 1);
  assert.ok(result.gaps.some(gap => gap.includes('material gap')));
  assert.ok(result.nextActions[0].includes('补齐材料'));
  assert.equal(result.verification, 'not-run');

  const rules = normalizeAppGallery({ schemaVersion: '1.0', status: 'completed', code: 'OK', data: { data: {
    total: 49, rules: [{ id: 'AG-PR-02', title: '权限场景与最小化', dimension: 'privacy' }],
  } } }, { root: '/project', action: 'rules', maxFindings: 20 });
  assert.equal(rules.items.length, 1);
  assert.equal(rules.items[0].source, 'privacy');
  assert.equal(rules.counts.total, 49);
});

test('DSH assets reports validation gaps and poster variants', () => {
  const validate = normalizeAssets({ schemaVersion: '1.0', status: 'incomplete', code: 'INCOMPLETE', data: {
    status: 'incomplete', summary: '设备宣传海报 · 12 张', missing: ['missing shots'],
    validation: { dimensions: 'passed', contrast: 'passed', missing: ['每设备至少 3 张截图'] },
    findings: [{ id: 'f1', ruleId: 'ASSET-APPGALLERY-COUNT', severity: 'medium', file: 'poster-spec', message: 'need more' }],
    variants: [{ id: 'v1', device: 'phone', fileName: 'phone-light.svg' }],
    artifacts: [{ role: 'manifest', path: '.quallens/artifacts/assets/run/poster.json' }], exported: [],
  } }, { root: '/project', action: 'validate', maxFindings: 20 });
  assert.equal(validate.operation, 'assets');
  assert.equal(validate.status, 'incomplete');
  assert.equal(validate.counts.variants, 1);
  assert.equal(validate.coverage[0].missing, 2, 'top-level and per-check gaps both count');
  assert.ok(validate.gaps.some(gap => gap.includes('每设备至少')));
  assert.ok(validate.nextActions[0].includes('修复素材'));

  const poster = normalizeAssets({ schemaVersion: '1.0', status: 'completed', code: 'OK', data: {
    status: 'completed', summary: 'poster', missing: [], validation: { missing: [] }, findings: [],
    variants: [{ id: 'v1', device: 'phone' }], artifacts: [], exported: ['.quallens/dsh/assets/phone/phone-light.svg'],
  } }, { root: '/project', action: 'poster', maxFindings: 20 });
  assert.ok(poster.nextActions[0].includes('导出目录'));
  assert.equal(poster.artifacts[0].path, '.quallens/dsh/assets/phone/phone-light.svg');
});

test('QL-18 poster existence is not validation: missing, not-run, failed, complete and legacy receipts', () => {
  const keys = ['dimensions', 'shotFormat', 'textLength', 'layout', 'contrast'];
  const passed = Object.fromEntries(keys.map(key => [key, 'passed']));
  const project = (validation, status = 'completed', missing = [], outer = status) => {
    const result = normalizeAssets({ status: outer, code: 'fixture', missing, data: {
      status, missing: [], variants: [{ device: 'phone', theme: 'light' }], validation,
    } }, { root: '/fixture', action: 'poster', maxFindings: 2 });
    return [result, cardMeta(result).assets.validation];
  };
  const [absent, absentCard] = project(undefined, 'incomplete', ['export failed']);
  assert.equal(absentCard.status, 'not-run');
  assert.equal(absent.coverage[0].checked, 0);
  assert.deepEqual(absentCard.missing, ['export failed']);
  assert.deepEqual(keys.map(key => absentCard.checks[key]), keys.map(() => 'unknown'));
  for (const key of keys) {
    const partial = project({ ...passed, [key]: 'not-run' })[1];
    assert.deepEqual([partial.status, partial.checks[key]], ['partial', 'not-run']);
    assert.equal(project({ ...passed, [key]: 'failed' })[1].status, 'failed');
    assert.equal(project({ ...passed, [key]: 'unsupported' })[1].status, 'partial');
  }
  const [complete, validated] = project({ ...passed, missing: [] });
  assert.deepEqual([validated.status, validated.checks, complete.coverage[0].checked, complete.coverage[0].total],
    ['passed', passed, 5, 5]);
  assert.equal(project({ status: 'passed', missing: [] })[1].status, 'unknown', 'legacy aggregate lacks item evidence');
  assert.equal(project({ status: 'not-run' })[1].status, 'not-run');
  assert.equal(project(passed, 'completed', [], 'incomplete')[1].status, 'partial');
  assert.deepEqual(project({ ...passed, missing: ['shot B', 'shot A'] }, 'completed', ['shot A'])[1].missing, ['shot A', 'shot B']);
  assert.equal(project({ ...passed, missing: ['shot B'] })[1].status, 'partial');
  assert.ok(!renderResult(absent).includes('覆盖：1/1'));
});

test('DSH device normalizes listing, logs, emulator state and crash runs', () => {
  const list = normalizeDevice({ schemaVersion: '1.0', status: 'completed', code: 'OK', data: { data: {
    devices: [{ serial: 'emulator-5554', kind: 'emulator', name: 'Pixel' }],
  } } }, { root: '/project', action: 'list', maxFindings: 20 });
  assert.equal(list.operation, 'device');
  assert.equal(list.items.length, 1);
  assert.equal(list.items[0].id, 'emulator-5554');
  assert.ok(list.nextActions.length === 0);
  // Identity only: the listing says so instead of implying a device matrix.
  assert.ok(list.gaps.some(gap => gap.includes('API 版本未回传')));
  const versioned = normalizeDevice({ schemaVersion: '1.0', status: 'completed', code: 'OK', data: { data: {
    devices: [{ serial: '33Z0', kind: 'device', name: 'Pura 70', deviceType: 'phone', apiVersion: '26' }],
  } } }, { root: '/project', action: 'list', maxFindings: 20 });
  assert.equal(versioned.items[0].source, 'device · phone');
  assert.equal(versioned.items[0].snippet, '26');
  assert.equal(versioned.gaps.length, 0);

  const empty = normalizeDevice({ schemaVersion: '1.0', status: 'completed', code: 'OK', data: { data: { devices: [] } } },
    { root: '/project', action: 'list', maxFindings: 20 });
  assert.ok(empty.nextActions[0].includes('连接设备'));

  const logs = normalizeDevice({ schemaVersion: '1.0', status: 'completed', code: 'OK', data: { data: {
    evidence: { result: 'line-1\nline-2', source: 'devecocli log', contentHash: 'c'.repeat(64) }, durationMs: 12, missing: [],
  } } }, { root: '/project', action: 'logs', maxFindings: 20 });
  assert.equal(logs.counts.lines, 2);
  assert.ok(logs.text.includes('line-2'));
  assert.ok(logs.nextActions[0].includes('空日志'));

  const start = normalizeDevice({ schemaVersion: '1.0', status: 'incomplete', code: 'INCOMPLETE', data: { data: {
    name: 'Pixel', statusAfter: 'unknown', stdout: '', stderr: '', missing: ['实例终态未确认；先重新列举，不能盲重试'],
  } } }, { root: '/project', action: 'emulator_start', maxFindings: 20 });
  assert.equal(start.status, 'incomplete');
  assert.ok(start.nextActions[0].includes('重新列举'));

  const denied = normalizeDevice({ schemaVersion: '1.0', status: 'requiresApproval', code: 'QUALLENS_APPROVAL_REJECTED',
    data: null, missing: ['未获批准（rejected）；设备操作未执行'] }, { root: '/project', action: 'emulator_start', maxFindings: 20 });
  assert.equal(denied.status, 'requiresApproval');
  assert.equal(denied.details.executed, false);
  assert.ok(denied.summary.includes('未执行'));
  assert.ok(denied.nextActions[0].includes('批准'));

  // The CLI answers with the capture document, not a generic run record.
  const crash = normalizeDevice({ schemaVersion: '1.0', status: 'completed', code: 'OK', data: { data: {
    device: 'emulator-5554', bundleName: 'io.demo', outputDir: '/project/.quallens/crash/x',
    faultlogs: [{ name: 'jscrash-1.log', bytes: 2048 }],
    hilog: { name: 'hilog.txt', bytes: 1024, lines: 8, bundleLines: 8, windowSeconds: 600 },
    missing: [],
  } } }, { root: '/project', action: 'crash_collect', maxFindings: 20 });
  assert.equal(crash.operation, 'device');
  assert.equal(crash.counts.faultlogs, 1);
  assert.equal(crash.items[0].id, 'jscrash-1.log');
  assert.equal(crash.status, 'completed');
  assert.equal(crash.details.hilog.lines, 8);
  assert.equal(crash.details.hilog.bundleLines, 8);
  assert.equal(crash.details.hilog.windowSeconds, 600);
});

test('DSH terminal envelopes survive ANSI prompts, echoes and CRLF', () => {
  const output = [
    '\u001b[33m计划待批准\u001b[0m',
    '请求 ID：677db208-481f-4216-8dc7-69eb0a4fcb9d',
    '输入 approve 677db208-481f-4216-8dc7-69eb0a4fcb9d 批准，或 reject 677db208-481f-4216-8dc7-69eb0a4fcb9d 拒绝：approve 677db208-481f-4216-8dc7-69eb0a4fcb9d',
    '{"schemaVersion":"1.0","status":"completed","code":"OK","data":{"data":{"devices":[]}},"missing":[]}',
  ].join('\r\n');
  assert.equal(stripAnsi('\u001b[32mok\u001b[0m'), 'ok');
  const envelope = envelopeFromTerminal(output);
  assert.equal(envelope.status, 'completed');
  assert.equal(envelopeFromTerminal('no json here'), undefined);
  assert.equal(envelopeFromTerminal('{"schemaVersion":"2.0"}'), undefined);
});

test('DSH scan findings keep the safe-local fix capability and a compact preview', () => {
  const result = normalizeScan({ schemaVersion: '1.0', status: 'completed', code: 'OK', data: { data: {
    status: 'completed', findings: [
      { id: 'f1', ruleId: 'ARKUI-IMAGE-DECODE-SIZE', severity: 'medium', file: 'entry/src/main/ets/pages/Index.ets',
        range: { start: 10, end: 12 }, message: 'image', fixCapability: 'safe-local',
        fixPlan: { file: 'entry/src/main/ets/pages/Index.ets', revision: 'r', contentHash: 'c',
          edits: [{ start: 12, end: 12, expectedText: '', newText: '.autoResize(true)' }] } },
      { id: 'f2', ruleId: 'ARKUI-STATE', severity: 'low', file: 'entry/src/main/ets/pages/Index.ets',
        range: { start: 20, end: 22 }, message: 'manual', fixCapability: 'manual' },
    ], missing: [], errors: [],
  } } }, { root: '/project', maxFindings: 20, scope: 'project' });
  assert.equal(result.findings[0].fixCapability, 'safe-local');
  assert.equal(result.findings[0].fixPlan.edits, 1);
  assert.ok(result.findings[0].fixPlan.preview.includes('.autoResize(true)'));
  assert.equal(result.findings[1].fixCapability, 'manual');
  assert.equal(result.findings[1].fixPlan, undefined);
});

test('DSH heavy analysis reports status, previews and output artifacts', () => {
  const status = normalizeHeavy({ schemaVersion: '1.0', status: 'completed', code: 'OK', data: { data: {
    sourceFiles: 27, identity: 'abc', node: 'v22.22.0', python: '/usr/bin/python3',
    operations: ['status', 'heap', 'native'], network: false, limits: { inputMiB: 256 },
    unavailable: ['htrace 转 SQLite 需要尚未分发的 trace_streamer'],
  } } }, { root: '/project', action: 'status' });
  assert.equal(status.operation, 'heavy');
  assert.equal(status.items.length, 3);
  assert.equal(status.details.network, false);
  assert.equal(status.counts.unavailable, 1);

  const heap = normalizeHeavy({ schemaVersion: '1.0', status: 'completed', code: 'OK', data: { data: {
    operation: 'heap', toolIdentity: 'id', inputs: [{ path: 'a.hprof', sha256: 'a'.repeat(64), bytes: 10 }],
    outputs: [{ path: 'heavy/out/cluster.json', sha256: 'b'.repeat(64), bytes: 20 }],
    preview: 'top retaining paths', transformedInput: false, limitation: 'candidate stacks only',
  } } }, { root: '/project', action: 'heap' });
  assert.equal(heap.counts.outputs, 1);
  assert.equal(heap.artifacts[0].path, 'heavy/out/cluster.json');
  assert.equal(heap.artifacts[0].contentHash, 'b'.repeat(64));
  assert.ok(heap.text.includes('top retaining paths'));
  assert.ok(heap.details.limitation.includes('candidate'));
});

test('DSH official check and compat keep diagnostics separate from coverage', () => {
  const official = normalizeCheck({ schemaVersion: '1.0', status: 'completed', code: 'OK', data: { data: {
    diagnostics: [{ file: 'entry/src/main/ets/pages/Index.ets', line: 3, column: 2, severity: 'medium',
      rule: 'DEVECO-LINT-X', message: 'lint', suggestion: 'fix' }],
    findings: [{ id: 'd1', ruleId: 'DEVECO-LINT-X', severity: 'medium', file: 'entry/src/main/ets/pages/Index.ets',
      line: 3, message: 'lint' }],
    lint: { status: 'completed', exitCode: 0 }, arkts: { status: 'completed', exitCode: 0 },
    toolchainIdentity: 'id',
  } } }, { root: '/project', action: 'official', maxFindings: 20 });
  assert.equal(official.operation, 'check');
  assert.equal(official.counts.total, 1);
  assert.equal(official.counts.findings, 1);
  // The aggregate exit code comes from the linters when the payload has none.
  assert.equal(official.details.exitCode, 0);
  assert.equal(official.details.diagnosticsTotal, 1);
  assert.equal(official.coverage.length, 2);
  assert.equal(official.coverage[0].id, 'lint');

  // A capped sample states both numbers instead of three unexplained ones.
  const many = Array.from({ length: 25 }, (_, index) => ({ id: `d${index}`, ruleId: 'R', severity: 'low',
    file: 'entry/src/main/ets/pages/Index.ets', line: index + 1, message: 'm' }));
  const truncated = normalizeCheck({ schemaVersion: '1.0', status: 'completed', code: 'OK', data: { data: {
    diagnostics: many, findings: many, lint: { status: 'completed', exitCode: 2 }, arkts: { status: 'completed', exitCode: 0 },
  } } }, { root: '/project', action: 'official', maxFindings: 20 });
  assert.equal(truncated.counts.total, 25);
  assert.equal(truncated.counts.findings, 20);
  assert.equal(truncated.truncated, true);
  assert.equal(truncated.details.exitCode, 2);
  assert.equal(truncated.details.diagnosticsSampleSize, 10);
  assert.equal(truncated.details.diagnosticsSample[0].ruleId, 'R');
  assert.match(truncated.summary, /25 条诊断，回传 20 条/);
  assert.deepEqual(truncated.gaps, [], 'limiting the displayed sample is not a coverage gap');
  assert.match(renderResult(truncated), /回传 20 \/ 共 25 条/);

  const compat = normalizeCheck({ schemaVersion: '1.0', status: 'completed', code: 'OK', data: { data: {
    diagnostics: [], findings: [], exitCode: 0, status: 'completed',
  } } }, { root: '/project', action: 'compat', maxFindings: 20 });
  assert.equal(compat.coverage[0].id, 'compat');
  assert.ok(compat.nextActions[0].includes('不等于工程通过'));
});

test('DSH crash_analyze projects the top project frame and stack preview', () => {
  const result = normalizeDevice({ schemaVersion: '1.0', status: 'completed', code: 'OK', data: { data: {
    source: 'file', path: '.quallens/crash/x/cppcrash.log', mode: 'crash',
    report: { schemaVersion: '1.0.0', logType: 'cpp_crash', identify: { type: 'cpp_crash' }, basicInfo: {},
      threads: [{ role: 'crash', frames: [{ raw: '#0 pc 0x1 libfoo.so' }, { raw: '#1 pc 0x2 foo.ets:12' }] }],
      hotspots: [{ title: 'SIGABRT', summary: 'abort in foo' }],
      topProjectFrame: { raw: '#1 pc 0x2 foo.ets:12', file: 'entry/src/main/ets/foo.ets', line: 12, column: 3 } },
    exitCode: 0, toolchainIdentity: 'id',
  } } }, { root: '/project', action: 'crash_analyze', maxFindings: 20 });
  assert.equal(result.findings.length, 1);
  assert.equal(result.counts.frames > 0, true);
  // A report with no frames says so instead of reporting a clean zero.
  const noFrames = normalizeDevice({ schemaVersion: '1.0', status: 'completed', code: 'OK', data: { data: {
    source: 'file', path: 'x.log', mode: 'crash', report: { logType: 'js_crash', threads: [] },
  } } }, { root: '/project', action: 'crash_analyze', maxFindings: 20 });
  assert.equal(noFrames.counts.frames, 0);
  assert.ok(noFrames.gaps.some(gap => gap.includes('未解析出栈帧')));
  assert.equal(result.findings[0].ruleId, 'CRASH-TOP-PROJECT-FRAME');
  assert.equal(result.findings[0].file, 'entry/src/main/ets/foo.ets');
  assert.equal(result.findings[0].line, 12);
  assert.equal(result.items[0].title, 'SIGABRT');
  assert.ok(result.text.includes('#0 pc 0x1'));
  assert.equal(result.details.logType, 'cpp_crash');
  assert.equal(result.details.topProjectFrame.file, 'entry/src/main/ets/foo.ets');
  assert.equal(result.details.topProjectFrame.line, 12);

  const empty = normalizeDevice({ schemaVersion: '1.0', status: 'incomplete', code: 'INCOMPLETE', data: { data: {
    source: 'file', path: 'a.log', mode: 'crash', error: '官方分析未返回结构化结果',
  } } }, { root: '/project', action: 'crash_analyze', maxFindings: 20 });
  assert.equal(empty.status, 'incomplete');
  assert.ok(empty.gaps.some(gap => gap.includes('官方分析')));
});

test('DSH card payload carries the bounded panel blocks', () => {
  const design = normalizeDesignReview({ schemaVersion: '1.0', status: 'completed', code: 'OK', data: { data: {
    status: 'completed', summary: '设计审阅 · completed',
    profile: { product: 'default', pages: [{ id: 'p1', title: '首页', route: 'pages/Index', module: 'entry',
      file: 'entry/src/main/ets/pages/Index.ets', components: ['A'], hdsComponents: [], states: [], source: 'route' }],
      components: ['A', 'B'], hdsComponents: [], devices: ['phone'], locales: ['zh_CN'], modules: ['entry'],
      visualSystem: { colors: [], floats: [], accent: '#1', surface: '#2', text: '#3', fontFamily: 'f' }, sourceFiles: 2 },
    theme: { baseColors: 3, darkColors: 1, missingDark: ['surface'], hardcodedColorCount: 4,
      semanticRoles: [{ role: 'accent', value: '#1A387AF5', status: 'checked' }, { role: 'surface', status: 'missing' }],
      colorFiles: ['a.json'] },
    audit: { checkedFiles: 2, summary: { rawFindingCount: 21, actionCount: 4 }, dimensions: [{ id: 'a11y', label: '无障碍', status: 'partial' }],
      groups: [{ id: 'g1', ruleId: 'DESIGN-FONT-SCALE', title: '固定字号', dimension: 'accessibility',
        severity: 'high', confidence: 1, count: 18, actionCount: 2, basisText: '项目策略 DESIGN-FONT-SCALE · phone', files: [], pages: [], message: 'm', impact: 'i', suggestion: 's',
        verification: 'v', source: 'rule', sourceLevel: 'official-required', h7Rules: [], occurrences: [] }],
      recommendations: [], verification: { status: 'not-run' } },
    artifacts: [], exported: [],
  } } }, { root: '/project', maxFindings: 20 });
  const designCard = cardMeta(design);
  assert.equal(designCard.design.pages.length, 1);
  assert.equal(designCard.design.pages[0].route, 'pages/Index');
  assert.deepEqual(designCard.design.components, ['A', 'B']);
  assert.equal(designCard.design.colors[0].role, 'accent');
  assert.equal(designCard.design.colors[0].value, '#1A387AF5');
  assert.equal(designCard.design.groups[0].count, 18);
  assert.equal(designCard.design.groups[0].actionCount, 2);
  assert.match(designCard.design.groups[0].basisText, /DESIGN-FONT-SCALE/);
  assert.equal(designCard.design.rawFindingCount, 21);
  assert.equal(designCard.design.actionCount, 4);
  assert.equal(designCard.design.dimensions[0].label, '无障碍');
  assert.equal(designCard.design.hardcoded, 4);
  assert.deepEqual(designCard.design.missingDark, ['surface']);

  const assets = normalizeAssets({ schemaVersion: '1.0', status: 'incomplete', code: 'INCOMPLETE', data: { data: {
    status: 'incomplete', summary: '发布素材 · incomplete',
    variants: [{ device: 'phone', theme: 'light', path: 'out/phone-light.svg' }],
    validation: { status: 'partial', missing: ['缺少平板截图'] },
    artifacts: [], exported: ['out/phone-light.svg'], artifactsRoot: '.quallens/dsh/assets',
  } } }, { root: '/project', action: 'poster', maxFindings: 20 });
  const assetsCard = cardMeta(assets);
  assert.equal(assetsCard.assets.variants[0].device, 'phone');
  assert.equal(assetsCard.assets.validation.status, 'partial');
  assert.deepEqual(assetsCard.assets.validation.missing, ['缺少平板截图']);
  assert.equal(assetsCard.assets.root, '.quallens/dsh/assets');
  assert.equal(assetsCard.assets.exported, 1);

  const device = normalizeDevice({ schemaVersion: '1.0', status: 'completed', code: 'OK', data: { data: {
    status: 'completed', action: 'emulator_start', name: 'Pixel_API_12', statusAfter: 'running',
    devices: [{ serial: 'emulator-5554', name: 'Pixel', kind: 'emulator' }],
  } } }, { root: '/project', action: 'emulator_start', maxFindings: 20 });
  const deviceCard = cardMeta(device);
  assert.equal(deviceCard.device.action, 'emulator_start');
  assert.equal(deviceCard.device.name, 'Pixel_API_12');
  assert.equal(deviceCard.device.statusAfter, 'running');
  // The model reads `renderResult` text, so an inventory must survive that projection.
  const emulators = normalizeDevice({ schemaVersion: '1.0', status: 'completed', code: 'OK', data: { data: {
    instances: [{ name: 'Pura 90 Pro Max 26', status: 'stopped' }],
  } } }, { root: '/project', action: 'emulator_list', maxFindings: 20 });
  assert.match(renderResult(emulators), /条目：/);
  assert.match(renderResult(emulators), /Pura 90 Pro Max 26/);

  // A payload that is not one of these operations carries no block at all.
  const scanCard = cardMeta(normalizeScan({ schemaVersion: '1.0', status: 'completed', code: 'OK', data: { data: {
    status: 'completed', findings: [], missing: [], errors: [], report: { summary: 's', coverage: [], gaps: [] },
  } } }, { root: '/project', maxFindings: 20 }));
  assert.equal(scanCard.design, undefined);
  assert.equal(scanCard.assets, undefined);
  assert.equal(scanCard.device, undefined);
});

test('DSH assets locale stays inside the renderer contract', () => {
  // `packages/core/src/assets/assets.ts` accepts only zh-CN and en. The panel's
  // default and the tool description must stay in that set: the HarmonyOS
  // `locales` pattern (zh / en_US / zh_Hans_CN) rejects the hyphen and must not
  // be reused for poster copy.
  const zhPrompt = assetsPosterPrompt('zh', {
    title: '', subtitle: '', cta: '', theme: 'both', devices: [], locale: '', shots: '', darkShots: '', output: '',
  });
  const enPrompt = assetsPosterPrompt('en', {
    title: '', subtitle: '', cta: '', theme: 'both', devices: [], locale: '', shots: '', darkShots: '', output: '',
  });
  assert.match(zhPrompt, /locale="zh-CN"/);
  assert.match(enPrompt, /locale="en"/);
  assert.ok(!/locale="zh_CN"/.test(zhPrompt));
});

test('QL-19 review filters have the dashboard lifetime and clear on both identity changes', async () => {
  const read = name => fs.readFile('packages/dsh-plugin/src/client/panel/' + name + '.tsx', 'utf8');
  const [dashboard, design] = await Promise.all([read('index'), read('design')]);
  // A tab section unmounts on every switch. Verify the real owner, reset effect and controlled props together.
  assert.match(dashboard, /\[review, setReview\]\s*=\s*useState[^;]+DEFAULT_REVIEW/);
  assert.match(dashboard, /useEffect\(\(\) => \{[^}]*setReview\(DEFAULT_REVIEW\)[^}]*\}, \[sessionId, root\]\)/);
  assert.match(dashboard, /createElement\(DesignSection, \{ api, form: review, setForm: setReview \}\)/);
  assert.doesNotMatch(design, /useState\(/);
});

test('QL-20 review dispatch parses both commas and newlines, dedupes, and never broadens an invalid selection', () => {
  const raw = ' pages/Index，pages/Detail, \r\npages/Index， ';
  for (const lang of ['en', 'zh']) {
    const form = { pages: raw, devices: ['tablet'] };
    const parsed = instructions.reviewPages(form.pages);
    assert.deepEqual(parsed, ['pages/Index', 'pages/Detail']);
    for (const prompt of [designReviewPrompt(lang, parsed, form.devices), designBriefPrompt(lang, parsed, form.devices)]) {
      assert.match(prompt, /pages=\["pages\/Index","pages\/Detail"\]/);
      assert.match(prompt, /devices=\["tablet"\]/);
    }
    assert.equal(form.pages, raw);
  }
  assert.equal(instructions.validReviewPages('，,\n'), false);
  assert.equal(instructions.validReviewPages('   '), true, 'intentionally blank means no filter');
});

test('QL-20 review returns the producer’s unmatched selector, and marks a legacy unconfirmed scope incomplete', () => {
  const pages = ['pages/Typo'];
  const options = { root: '/fixture', maxFindings: 2, pages };
  const a = { status: 'completed', code: 'OK', data: { status: 'completed',
    profile: { pages: 8, components: 4 }, findings: [], missing: [] } };
  const legacy = normalizeDesignReview(a, options);
  assert.equal(legacy.status, 'incomplete');
  assert.ok(legacy.gaps.some(gap => gap.includes('pages/Typo')));
  a.data.profile = { pages: 0, components: 0, pageSelection: { requested: pages, matched: [], unmatched: pages } };
  const meta = cardMeta(normalizeDesignReview(a, options));
  assert.equal(meta.status, 'incomplete');
  assert.deepEqual(meta.design?.unmatchedPages, ['pages/Typo']);
  assert.equal(meta.design?.pageCount, 0);
});

test('QL-20 显式空页面及拆分后非法的筛选在服务入口拒绝；只有未传才审阅整个产品', async t => {
  const commands = [];
  const service = await taskService(t, null, [], { design: spec => {
    commands.push(spec.command);
    return shellOutput({ status: 'completed', profile: { pages: 4 }, findings: [] });
  } });
  const exec = { signal: new AbortController().signal };
  for (const pages of [[], ['   '], ['，,\n'], ['pages/Index，--bad'], ['a\0b'],
    ['a'.repeat(201)], [Array.from({ length: 65 }, (_, i) => 'p' + i).join('，')]]) {
    await assert.rejects(service.designReview({ pages }, exec), { code: 'TOOL_ARGS' });
  }
  assert.equal(commands.length, 0);
  assert.equal((await service.designReview({}, exec)).status, 'completed');
  assert.equal(commands.length, 1);
  assert.ok(!commands[0].includes('--pages'));
});

test('QL-20 服务、面板和回执核对使用同一组有序去重页面，不把复合字符串当作一个路由', async t => {
  const pages = [' pages/Index，pages/Detail', 'pages/Detail,\r\npages/Index', 'pages/Next '];
  const requested = instructions.reviewPages(pages.join('\n'));
  const matched = requested.map(route => 'entry/src/main/ets/' + route + '.ets');
  let receipt = { requested, matched, unmatched: [] };
  const commands = [];
  const service = await taskService(t, null, [], { design: spec => {
    commands.push(spec.command);
    return shellOutput({ status: 'completed', profile: { pages: matched.length, pageSelection: receipt } });
  } });
  const exec = { signal: new AbortController().signal };
  const checked = await service.designReview({ pages }, exec);
  assert.deepEqual([checked.status, checked.gaps], ['completed', []]);
  assert.ok(commands[0].includes(buildCommand(['--pages', requested.join(',')])));
  for (receipt of [{ requested: pages, matched, unmatched: [] }, { requested, matched: [null], unmatched: [] },
    { requested, matched: matched.slice(0, 2), unmatched: ['pages/Next'] }]) {
    const incomplete = await service.designReview({ pages }, exec);
    assert.equal(incomplete.status, 'incomplete');
    assert.ok(incomplete.gaps.some(text => text.includes('pages/Next')));
  }
});

test('QL-21 all fourteen registered domains dispatch only the selected operation in both languages', async () => {
  const defs = new Map();
  registerQualLensTools({ tools: { register: tool => defs.set(tool.name, tool) } });
  const choices = defs.get('quallens_govern').parameters.properties.operation.enum;
  assert.deepEqual(choices, ['impact', 'tests', 'privacy', 'size', 'dependencies', 'accessibility', 'lifecycle', 'power',
    'release-config', 'multidevice', 'app-config', 'migration', 'architecture', 'web-security']);
  for (const lang of ['zh', 'en']) {
    const dict = lang === 'zh' ? zh : en;
    assert.doesNotMatch(actionPrompt(lang, 'govern'), /默认跑|run accessibility/i);
    for (const operation of choices) {
      assert.ok(dict['govern.' + operation], operation);
      const prompt = instructions.governPrompt(lang, operation);
      assert.match(prompt, /quallens_govern/);
      assert.deepEqual([...prompt.matchAll(/operation="([^"]+)"/g)].map(match => match[1]), [operation]);
      let sent;
      const receipt = await dispatch({ sessions: { using: (_id, _opts, handler) => handler({ binding: {
        session: { prompt: content => { sent = content[0].text; return { ok: true }; } } } }) } }, 'session', prompt, k => dict[k]);
      assert.equal(receipt.outcome, 'sent');
      assert.equal(sent, prompt);
      const unsent = await dispatch(undefined, undefined, prompt, k => dict[k]);
      assert.notEqual(unsent.outcome, 'sent');
    }
    assert.throws(() => instructions.governPrompt(lang, 'napi'));
  }
});

test('DSH client dictionaries keep both baseline languages complete', () => {
  const zhKeys = Object.keys(zh).sort();
  const enKeys = Object.keys(en).sort();
  assert.deepEqual(enKeys, zhKeys);
  for (const key of zhKeys) {
    assert.ok(String(zh[key]).trim().length > 0, `empty zh value for ${key}`);
    assert.ok(String(en[key]).trim().length > 0, `empty en value for ${key}`);
  }
  // Placeholders and field names must survive translation untouched.
  assert.equal(zh['app.title'], en['app.title']);
  assert.equal(zh['section.overview'].length > 0 && en['section.overview'].length > 0, true);
  assert.notEqual(zh['section.overview'], en['section.overview']);
});

test('DSH panel buttons compose the instruction each tool action reads', () => {
  const assets = { title: 'T', subtitle: 'S', cta: 'C', theme: 'light', devices: ['phone'], locale: 'zh-CN',
    shots: 'a.png\nb.png', darkShots: '', output: '.quallens/dsh/assets' };
  const device = { serial: 'emulator-5554', bundle: 'io.demo', path: 'faultlog/a.log', name: 'Pixel_API_12',
    tail: '400', level: 'I', follow: '0', maxFaultLogs: '2' };
  const store = { metadata: 'AppScope/app.json5', privacyPolicy: 'docs/privacy.md', screenshots: 'a.png', artifact: 'entry.hap' };

  // Overview: every action names its tool and the arguments it needs.
  assert.match(actionPrompt('zh', 'status'), /quallens_status/);
  assert.match(actionPrompt('zh', 'status'), /checkEnvironment=true/);
  assert.match(actionPrompt('zh', 'scan'), /quallens_scan/);
  assert.match(actionPrompt('zh', 'scan'), /scope="project"/);
  assert.match(actionPrompt('zh', 'diagnose'), /quallens_diagnose/);
  assert.match(actionPrompt('zh', 'check'), /quallens_check/);
  assert.match(actionPrompt('zh', 'check'), /mode="both"/);
  assert.match(actionPrompt('zh', 'deep'), /quallens_deep/);
  assert.match(actionPrompt('zh', 'govern'), /quallens_govern/);
  assert.match(actionPrompt('en', 'scan'), /Use the QualLens quallens_scan tool/);

  // Design: page and device filters reach the review, the brief asks for evidence.
  const review = designReviewPrompt('zh', ['pages/Index'], ['phone']);
  assert.match(review, /quallens_design_review/);
  assert.match(review, /pages=\["pages\/Index"\]/);
  assert.match(review, /devices=\["phone"\]/);
  assert.match(designBriefPrompt('zh'), /quallens_design_review/);
  assert.match(designBriefPrompt('zh'), /设计简报/);
  assert.match(designBriefPrompt('en'), /design brief/);

  // Assets: both actions carry the form, and dark shots ride along when given.
  const poster = assetsPosterPrompt('zh', assets);
  assert.match(poster, /action="poster"/);
  assert.match(poster, /title="T"/);
  assert.match(poster, /theme="light"/);
  assert.match(poster, /devices=\["phone"\]/);
  assert.match(poster, /locale="zh-CN"/);
  assert.match(poster, /shots=\["a\.png","b\.png"\]/);
  assert.match(poster, /output="\.quallens\/dsh\/assets"/);
  assert.ok(!poster.includes('darkShots'), 'an empty dark-shot list must be omitted');
  assert.match(assetsPosterPrompt('zh', { ...assets, darkShots: 'd.png' }), /darkShots=\["d\.png"\]/);
  const validate = assetsValidatePrompt('zh', assets);
  assert.match(validate, /action="validate"/);
  assert.ok(!validate.includes('title='), 'validation does not read poster copy');
  assert.ok(!validate.includes('output='), 'validation rejects an output directory');
  const capture = assetsCapturePosterPrompt('zh', { ...assets, shots: '', device: 'emulator-5554',
    labels: '首页,设置', launch: true });
  assert.match(capture, /quallens_device/);
  assert.match(capture, /action="capture"/);
  assert.match(capture, /device="emulator-5554"/);
  assert.match(capture, /labels=\["首页","设置"\]/);
  assert.match(capture, /launch=true/);
  assert.match(capture, /quallens_assets/);
  assert.match(capture, /action="poster"/);
  assert.ok(capture.includes('不要要求我提供截图'));
  assert.match(capture, /应用启动后崩溃/);
  assert.match(capture, /--no-launch/);
  const storeCapture = appGalleryCapturePrompt('zh', { ...store, device: 'emulator-5554', labels: '首页,设置', launch: true });
  assert.match(storeCapture, /quallens_device/);
  assert.match(storeCapture, /action="capture"/);
  assert.match(storeCapture, /quallens_appgallery/);
  assert.match(storeCapture, /action="check"/);
  assert.ok(storeCapture.includes('不要要求我提供截图'));

  // Device: each action carries only the fields it reads.
  const list = devicePrompt('zh', 'list', device);
  assert.match(list, /action="list"/);
  for (const noise of ['level=', 'tail=', 'followSeconds=', 'maxFaultLogs=', 'device=', 'path=']) {
    assert.ok(!list.includes(noise), `list must not carry ${noise}`);
  }
  assert.match(devicePrompt('zh', 'emulator_start', device), /name="Pixel_API_12"/);
  const logs = devicePrompt('zh', 'logs', device);
  assert.match(logs, /device="emulator-5554"/);
  assert.match(logs, /bundle="io\.demo"/);
  assert.match(logs, /tail=400/);
  assert.match(devicePrompt('zh', 'crash_analyze', device), /path="faultlog\/a\.log"/);
  const collect = devicePrompt('zh', 'crash_collect', device);
  assert.match(collect, /maxFaultLogs=2/);
  assert.ok(!collect.includes('path='), 'collection does not read a log path');

  // Store: the precheck carries its materials, the rule lookup carries a page size.
  const check = appGalleryPrompt('zh', store);
  assert.match(check, /action="check"/);
  assert.match(check, /metadata="AppScope\/app\.json5"/);
  assert.match(check, /privacyPolicy="docs\/privacy\.md"/);
  assert.match(check, /artifact="entry\.hap"/);
  assert.match(appGalleryRulesPrompt('zh'), /action="rules"/);
});

test('DSH client resolves the Session workspace before asking the host', () => {
  // A page tab receives no path, so the root comes from the Workspace owning the
  // Session, then from the Session summary's cwd.
  const workspaces = { list: { getSnapshot: () => ({ items: [
    { workspaceId: 'w1', path: '/work/other', sessionIds: ['session-b'] },
    { workspaceId: 'w2', path: '/work/app', sessionIds: ['session-a'] },
  ] }) } };
  assert.equal(workspaceRootOf({ workspaces }, 'session-a'), '/work/app');
  assert.equal(workspaceRootOf({ workspaces: { list: { getSnapshot: () => ({ items: [] }) } },
    sessions: { list: { getSnapshot: () => ({ byId: { 'session-a': { cwd: '/loose/dir' } } }) } } }, 'session-a'), '/loose/dir');
  assert.equal(workspaceRootOf({}, 'session-a'), undefined);
  assert.equal(workspaceRootOf({ workspaces }, undefined), undefined);
});

test('DSH client context and hydration read the host routes', async () => {
  const calls = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    if (String(url).startsWith('/api/quallens/context')) {
      return { ok: true, json: async () => ({ ok: true, root: '/work/app', harmony: true }) };
    }
    return { ok: true, json: async () => ({ ok: true, results: [
      { op: 'check', updatedAt: '2026-11-13T08:00:00.000Z', bytes: 10, card: { v: 1, op: 'check', status: 'completed', code: 'OK', summary: 'checked' } },
    ] }) };
  };
  try {
    assert.deepEqual(await fetchProjectContext('/work/app'), { root: '/work/app', harmony: true });
    assert.match(calls[0], /^\/api\/quallens\/context\?root=%2Fwork%2Fapp$/);
    assert.equal(await hydrateResults('session-routes', '/work/app'), 1);
    assert.match(calls[1], /^\/api\/quallens\/results\?root=%2Fwork%2Fapp$/);
    assert.equal(readCards('session-routes', '/work/app').byOp.get('check')?.summary, 'checked');

    globalThis.fetch = async () => ({ ok: true, json: async () => ({ ok: true, harmony: false }) });
    assert.deepEqual(await fetchProjectContext('/work/other'), { harmony: false });
    // An unavailable route is distinct from an answered non-HarmonyOS project.
    globalThis.fetch = async () => ({ ok: false, json: async () => ({}) });
    assert.deepEqual(await fetchProjectContext('/work/app'), { harmony: false, unavailable: true });
    assert.equal(await hydrateResults('session-routes', '/work/app'), 0);
    globalThis.fetch = async () => { throw Error('offline'); };
    assert.deepEqual(await fetchProjectContext(undefined), { harmony: false, unavailable: true });
  } finally { globalThis.fetch = realFetch; }
});

test('DSH 查询按字面传递文本并在 CLI 前校验标识符', () => {
  for (const query of ['--format', '--', '带 空格的文本']) {
    const parsed = parseArguments(queryArguments({ kind: 'docs', action: 'search', query }));
    assert.deepEqual(parsed.args, [query]);
    assert.deepEqual(parsed.options, { format: 'json' });
  }
  assert.throws(() => queryArguments({ kind: 'rules', action: 'read', id: '--format' }), /id/);
  assert.throws(() => queryArguments({ kind: 'docs', action: 'read', id: 'entry', hash: '--format' }), /hash/);
  assert.throws(() => requireCliValue('--format', 'product', 128), /product/);
});

test('DSH report route rejects symlinks that escape .quallens', async t => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-dsh-report-'));
  const outside = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-dsh-outside-'));
  t.after(async () => {
    await fs.rm(root, { recursive: true, force: true });
    await fs.rm(outside, { recursive: true, force: true });
  });
  await fs.mkdir(path.join(root, '.quallens'), { recursive: true });
  await fs.writeFile(path.join(root, '.quallens', 'report.html'), '<h1>report</h1>');
  await fs.writeFile(path.join(root, '.quallens', 'poster.png'), 'poster fixture');
  await fs.writeFile(path.join(outside, 'secret.txt'), 'outside-secret');
  let symlinked = true;
  try { await fs.symlink(path.join(outside, 'secret.txt'), path.join(root, '.quallens', 'leak.html')); }
  catch (error) { if (error.code === 'EPERM' || error.code === 'ENOSYS') symlinked = false; else throw error; }
  let handler;
  const server = { register: info => { handler = info.handler; return () => {}; }, getOrigin: () => 'http://127.0.0.1:1234' };
  const ctx = { get: name => name === 'workspaceRegistry' ? { list: () => [{ path: root }] } :
    name === 'webServer' ? server : undefined };
  assert.equal(typeof registerResultRoutes(ctx, () => undefined), 'function');
  const request = async (target, headers = {}) => new Promise(resolve => {
    const res = {
      status: 0, headers: {},
      writeHead(status, headers) { this.status = status; this.headers = headers; },
      end(body) { resolve({ status: this.status, headers: this.headers,
        body: Buffer.isBuffer(body) ? body.toString() : String(body) }); }
    };
    handler({ method: 'GET', url: `/api/quallens/report?root=${encodeURIComponent(root)}&path=${encodeURIComponent(target)}`,
      headers: { host: '127.0.0.1:1234', ...headers } }, res);
  });
  const normal = await request('.quallens/report.html');
  assert.equal(normal.status, 200);
  assert.equal(normal.body, '<h1>report</h1>');
  assert.match(normal.headers['content-security-policy'], /(?:^|; )sandbox\b/);
  assert.doesNotMatch(normal.headers['content-security-policy'], /allow-same-origin|script-src[^;]*unsafe-inline/);
  for (const script of [docsSiteBrowser, PREVIEW_INTERACTIONS]) {
    const hash = createHash('sha256').update(script).digest('base64');
    assert.ok(normal.headers['content-security-policy'].includes(`'sha256-${hash}'`));
  }
  assert.match(normal.headers['content-security-policy'], /sha256-Xll6MgVsgXK7N0pFW3ZL6qRY9NxrAkTPFFF8giwvcgs=/,
    'previously generated UI artifacts remain interactive');
  assert.equal((await request('.quallens/report.html', { 'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate' })).status, 403);
  assert.equal((await request('.quallens/report.html', {
    'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'navigate', origin: 'dsh-app://app' })).status, 200);
  assert.equal((await request('.quallens/poster.png', {
    'sec-fetch-site': 'cross-site', 'sec-fetch-mode': 'no-cors', 'sec-fetch-dest': 'image' })).status, 200);
  assert.equal((await request('.quallens/missing.html')).status, 404);
  assert.equal((await request('../outside.txt')).status, 403);
  if (symlinked) {
    const escaped = await request('.quallens/leak.html');
    assert.equal(escaped.status, 403);
    assert.ok(!escaped.body.includes('outside-secret'));
  }
});

test('DSH overview keeps the newest diagnosis first after network and cache hydration', async () => {
  const originalFetch = globalThis.fetch;
  const originalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const storage = new Map();
  const root = '/work/report-order';
  const results = [
    { op: 'diagnose', updatedAt: '2026-11-30T08:00:00.000Z', card: { v: 1, op: 'diagnose', status: 'completed', summary: 'new diagnosis' } },
    { op: 'check', updatedAt: '2026-11-29T08:00:00.000Z', card: { v: 1, op: 'check', status: 'completed', summary: 'old check' } },
  ];
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: key => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
  } });
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ ok: true, results }) });
  try {
    assert.equal(await hydrateResults('latest-network', root), 2);
    assert.deepEqual(readCards('latest-network', root).order, ['diagnose', 'check']);
    assert.equal(hydrateFromCache('latest-cache', root), 2);
    assert.deepEqual(readCards('latest-cache', root).order, ['diagnose', 'check']);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalStorage) Object.defineProperty(globalThis, 'localStorage', originalStorage);
    else delete globalThis.localStorage;
  }
});

test('DSH 迟到的恢复只补空位，工作区切换不覆盖实时结果', async () => {
  const original = globalThis.fetch;
  const reply = Promise.withResolvers();
  const session = 'hydration-live-race';
  const root = '/work/current';
  const other = '/work/other';
  const card = (op, summary, workspace = root) => ({ v: 1, op, status: 'completed', summary, project: { root: workspace } });
  globalThis.fetch = async () => ({ ok: true, json: () => reply.promise });
  try {
    const pending = hydrateResults(session, root);
    recordResult(session, card('scan', '实时'));
    recordResult(session, card('scan', '另一工程', other));
    reply.resolve({ ok: true, root, results: [
      { op: 'scan', updatedAt: '2026-12-23T10:00:00.000Z', card: card('scan', '旧扫描') },
      { op: 'check', updatedAt: '2026-12-23T09:00:00.000Z', card: card('check', '补入检查') },
    ] });
    assert.equal(await pending, 1);
    const snapshot = readCards(session, root);
    assert.deepEqual(snapshot.order, ['scan', 'check']);
    assert.equal(snapshot.byOp.get('scan')?.summary, '实时');
    assert.equal(snapshot.history.has('scan'), false);
    assert.equal(readCards(session, other).byOp.get('scan')?.summary, '另一工程');
  } finally { globalThis.fetch = original; }
});

test('DSH 同一恢复结果不增加历史，迟到的较旧恢复无法回退卡片', async () => {
  const original = globalThis.fetch;
  const originalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const storage = new Map();
  const root = '/work/repeated';
  const session = 'hydration-repeat';
  const entry = (updatedAt, summary) => ({ op: 'scan', updatedAt,
    card: { v: 1, op: 'scan', status: 'completed', summary, project: { root } } });
  const older = entry('2026-12-23T09:00:00.000Z', '旧版');
  const newer = entry('2026-12-23T10:00:00.000Z', '新版');
  const reply = results => ({ ok: true, json: async () => ({ ok: true, root, results }) });
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: key => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
  } });
  try {
    globalThis.fetch = async () => reply([older]);
    await hydrateResults('seed-cache', root);
    assert.equal(hydrateFromCache(session, root), 1);
    const initial = readCards(session, root);
    assert.equal(hydrateFromCache(session, root), 0);
    assert.equal(await hydrateResults(session, root), 0);
    assert.equal(readCards(session, root), initial);
    globalThis.fetch = async () => reply([newer]);
    assert.equal(await hydrateResults(session, root), 1);
    globalThis.fetch = async () => reply([older]);
    assert.equal(await hydrateResults(session, root), 0);
    assert.equal(readCards(session, root).byOp.get('scan')?.summary, '新版');
    assert.deepEqual(readCards(session, root).history.get('scan')?.map(item => item.summary), ['旧版']);
    assert.equal(hydrateFromCache('remount', root), 1);
    assert.equal(readCards('remount', root).byOp.get('scan')?.summary, '新版');
  } finally {
    globalThis.fetch = original;
    if (originalStorage) Object.defineProperty(globalThis, 'localStorage', originalStorage);
    else delete globalThis.localStorage;
  }
});

test('DSH 恢复和对话收到同一结果时不重复写入趋势', async () => {
  const original = globalThis.fetch;
  const root = '/work/same-result';
  const session = 'hydration-same-result';
  const first = { v: 1, op: 'scan', status: 'completed', code: 'OK', summary: '同一结果',
    project: { root }, resultId: 'a'.repeat(64) };
  const entry = (card, hour) => ({ op: 'scan', updatedAt: `2026-12-23T${hour}:00:00.000Z`, card });
  let results = [entry(first, '09')];
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ ok: true, root, results }) });
  try {
    assert.equal(await hydrateResults(session, root), 1);
    recordResult(session, { ...first });
    assert.equal(readCards(session, root).history.has('scan'), false);
    results = [entry({ ...first, resultId: 'b'.repeat(64), summary: '晚到恢复' }, '10')];
    assert.equal(await hydrateResults(session, root), 0);
    assert.equal(readCards(session, root).byOp.get('scan')?.summary, '同一结果');
  } finally { globalThis.fetch = original; }
});

test('DSH discards an older workspace result even if the host responds after abort', async () => {
  const original = globalThis.fetch;
  let complete;
  globalThis.fetch = async () => ({ ok: true, json: () => new Promise(resolve => { complete = resolve; }) });
  try {
    const abort = new AbortController();
    const pending = hydrateResults('workspace-switched', '/old', abort.signal);
    await Promise.resolve();
    abort.abort();
    complete({ ok: true, results: [{ card: { v: 1, op: 'check', status: 'completed', summary: 'old' } }] });
    assert.equal(await pending, 0);
    assert.equal(readCards('workspace-switched', '/old').byOp.size, 0);
  } finally { globalThis.fetch = original; }
});

test('DSH copy waits for the clipboard and distinguishes rejection and missing capability', async () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  let finish;
  const install = value => Object.defineProperty(globalThis, 'navigator', { configurable: true, value });
  try {
    install({ clipboard: { writeText: text => {
      assert.equal(text, '/工程/报告.md');
      return new Promise(resolve => { finish = resolve; });
    } } });
    let settled = false;
    const waiting = copyText('/工程/报告.md').then(outcome => { settled = true; return outcome; });
    await Promise.resolve();
    assert.equal(settled, false);
    finish();
    assert.equal(await waiting, 'common.copied');
    install({ clipboard: { writeText: () => Promise.reject(Error('denied')) } });
    assert.equal(await copyText('path'), 'common.copyDenied');
    install({});
    assert.equal(await copyText('path'), 'common.copyUnavailable');
    const host = { sessions: { using: async (_session, _opts, action) => action({
      binding: { session: { prompt: async () => ({ ok: true }) } },
    }) } };
    assert.deepEqual(await dispatch(host, 'active', 'fixture', key => en[key]), { outcome: 'sent' });
    host.sessions.using = async () => false;
    const failed = await dispatch(host, 'active', 'fixture', key => en[key]);
    assert.equal(failed.outcome, 'failed');
    assert.ok(failed.reason.includes(en['common.copyUnavailable']));
  } finally {
    if (original) Object.defineProperty(globalThis, 'navigator', original);
    else delete globalThis.navigator;
  }
});

const reportOptions = { root: '/fixture', scope: 'project', maxFindings: 3 };
const findingAt = i => ({ ruleId: 'R' + i, severity: 'low', file: 'Index.ets', range: { start: i, end: i + 1 },
  message: 'fixture', fixCapability: 'manual' });
function scanRunFixture(n) {
  return { status: 'completed', taskType: 'scan', producer: 'fixture-core', projectId: 'a'.repeat(64),
    scope: ['Index.ets'], inputHash: 'b'.repeat(64), data: { scanScope: 'project' },
    environment: { product: 'phone', rulesVersion: 'rules', coreVersion: 'core', targetApi: 26,
      sdkDeclarationsHash: 'c'.repeat(64), contextHash: 'd'.repeat(64), moduleScopeHash: 'e'.repeat(64) },
    missing: [], errors: [], findings: Array.from({ length: n }, (_, i) => findingAt(i)),
    report: { status: 'completed', execution: { cancelled: false, truncated: false },
      coverage: [{ id: 'rules', status: 'checked' }], coverageSummary: { checked: 1, total: 1, missing: 0 },
      gaps: [], verification: { status: 'not-run' } } };
}
function scanCard(run, options = reportOptions, outer = run.status) {
  return cardMeta(normalizeScan({ schemaVersion: '1.0', status: outer, code: outer === 'completed' ? 'OK' : 'NOT_OK',
    data: { data: run } }, options));
}

// Use the CLI decorator and the DSH stdout parser, not a card-shaped stand-in.
function cliScanProjection(reading, change = () => {}, options = reportOptions) {
  const run = { ...scanRunFixture(8), runId: 'fixture-scan' };
  Object.assign(run.report, { schemaVersion: 'quallens.task-report/1.0', taskId: run.runId, kind: 'scan',
    ...(reading ? { reading } : {}) });
  const wire = decorateCliResult({ schemaVersion: '1.0', status: 'completed', code: 'OK', missing: [],
    data: { callId: 'call-fixture', toolId: 'quality.projectScan', status: 'completed', exitCode: null, truncated: false,
      data: run, evidence: [], artifacts: [], missing: [] } });
  // Test inputs below also exercise inconsistent external CLI receipts, after serialization.
  const input = JSON.parse(JSON.stringify(wire));
  if (reading) input.report.reading = { ...reading };
  else delete input.report.reading;
  change(input, input.data.data);
  return normalizeScan(normalization.parseEnvelope(JSON.stringify(input)), options);
}

test('QL-41 DSH reads the same four scanner cases as CLI and DevEco, including an old and a cancelled report', async () => {
  const cases = JSON.parse(await fs.readFile('packages/QualLensDebugKit/validation/report-reading-cases.json', 'utf8'));
  for (const c of cases) {
    const run = { ...scanRunFixture(c.dimension === 'risk' ? 1 : 0), runId: 'reading', taskType: 'scan',
      status: c.status, scope: ['Page.ets'], evidence: [], missing: c.missing ?? [], errors: [],
      data: c.legacy ? {} : { scanScope: c.scope, qualityDimensions: [{ id: 'arkts-contract', title: '契约',
        status: c.dimension, checkedFiles: ['Page.ets'], findingIds: [], missing: c.missing ?? [] }] } };
    run.report = projectTaskReport(run);
    if (c.legacy) { delete run.report.reading; delete run.report.verification; }
    const wire = decorateCliResult({ schemaVersion: '1.0', status: c.status, code: 'OK', missing: run.missing,
      data: { toolId: 'quality.projectScan', status: c.status, data: run, truncated: false, missing: run.missing } });
    assert.deepEqual(wire.report.reading, c.expected, c.label);
    const meta = cardMeta(normalizeScan(normalization.parseEnvelope(JSON.stringify(wire)),
      { ...reportOptions, scope: c.scope === 'current-file' ? 'file' : 'project' }));
    assert.deepEqual({ scope: meta.facts?.scope, execution: meta.facts?.execution, coverage: meta.facts?.coverage,
      verification: meta.facts?.verification }, c.expected, c.label);
  }
});

test('QL-41 reads matching current CLI reading fields, including a decorated top-level-only report', () => {
  const reading = { scope: 'changed', execution: 'completed', coverage: 'partial', verification: 'stale' };
  for (const topOnly of [false, true]) {
    const result = cliScanProjection(reading, (_wire, run) => { if (topOnly) delete run.report; });
    const meta = cardMeta(result);
    assert.deepEqual([meta.status, meta.facts.scope, meta.facts.coverage, meta.facts.verification],
      ['completed', 'changed', 'partial', 'stale']);
    assert.equal(result.verification, 'stale');
    assert.equal(meta.facts.comparisonKey, undefined, 'a changed selection is not the full project');
  }
  const incomplete = cliScanProjection({ ...reading, execution: 'incomplete' });
  assert.equal(incomplete.status, 'incomplete');
  for (const execution of ['queued', 'running']) {
    const ongoing = cliScanProjection({ ...reading, execution });
    assert.equal(ongoing.status, 'incomplete', 'a nonterminal receipt cannot finish a DSH tool green');
    assert.equal(cardMeta(ongoing).facts.execution, execution);
  }
});

test('QL-41 explicit unknown is retained; invalid fields and unsupported or unrelated reports fall back', () => {
  const reading = { scope: 'unknown', execution: 'completed', coverage: 'unknown', verification: 'unknown' };
  const unknown = cliScanProjection(reading);
  assert.deepEqual([unknown.facts.scope, unknown.facts.coverage, unknown.facts.verification, unknown.verification],
    ['unknown', 'unknown', 'unknown', 'unknown']);
  const invalid = cliScanProjection({ scope: 0, execution: 'passed', coverage: 'partial', verification: false });
  assert.deepEqual([invalid.status, invalid.facts.scope, invalid.facts.coverage, invalid.verification],
    ['completed', 'project', 'partial', 'not-run']);
  for (const [change, expectedVerification] of [
    [(wire, run) => { wire.report.schemaVersion = run.report.schemaVersion = 'future-report/9'; }, 'not-run'],
    [(wire, run) => { delete run.report; wire.report = { ...wire.report, taskId: 'another-run' }; }, 'unknown'],
    [(wire, run) => { delete run.report; wire.report = { ...wire.report, kind: 'diagnosis' }; }, 'unknown'],
  ]) {
    const legacy = cliScanProjection(reading, change);
    assert.equal(legacy.facts.scope, 'project');
    assert.equal(legacy.facts.verification, expectedVerification);
    assert.equal(legacy.verification, expectedVerification);
  }
  const old = cliScanProjection(undefined);
  assert.deepEqual([old.facts.scope, old.facts.coverage, old.facts.verification], ['project', 'complete', 'not-run']);
});

test('QL-41 shared successful reading does not override cancellation, failure, upstream truncation or gaps', () => {
  const reading = { scope: 'project', execution: 'completed', coverage: 'complete', verification: 'verified' };
  const project = change => cliScanProjection(reading, (wire, run) => {
    run.report.verification.status = 'verified'; change(wire, run);
  });
  for (const status of ['failed', 'cancelled']) {
    const result = project(wire => { wire.status = status; });
    assert.equal(result.status, status);
    assert.notEqual(result.facts?.coverage, 'complete');
    assert.notEqual(result.verification, 'verified');
    assert.equal(cardMeta(result).facts?.comparisonKey, undefined);
  }
  for (const change of [wire => { wire.data.truncated = true; }, (_wire, run) => { run.report.execution.truncated = true; }]) {
    const result = project(change);
    assert.equal(result.truncated, true);
    assert.equal(result.facts.coverage, 'partial');
    assert.notEqual(result.verification, 'verified');
    assert.equal(result.facts.comparisonKey, undefined);
  }
  assert.equal(project(wire => { wire.missing = ['input missing']; }).facts.coverage, 'partial');
  const clipped = project(() => {});
  assert.deepEqual([clipped.truncated, clipped.facts.coverage, clipped.verification], [true, 'complete', 'verified']);
});

test('QL-41 旧单文件的 findings 和范围声明都不是覆盖或复验回执', () => {
  for (const scope of [undefined, ['Page.ets']]) {
    const wire = { status: 'completed', code: 'OK', data: { data: { status: 'completed', scope, findings: [] } } };
    const result = normalizeScan(wire, { ...reportOptions, scope: 'file' });
    assert.deepEqual(result.coverage, []);
    assert.equal(result.counts.checked, undefined);
    assert.deepEqual([result.verification, result.facts.coverage, result.facts.comparisonKey], ['unknown', 'unknown', undefined]);
    assert.equal(reportView.previewCount(cardMeta(result)), undefined);
  }
  for (const status of ['completed', 'failed', 'cancelled']) {
    const wire = { status, code: 'OK', data: { status, findings: [] } };
    for (const result of [normalizeScan(wire, reportOptions), normalizeDiagnose(wire, reportOptions)]) {
      assert.equal(result.verification, 'unknown');
      assert.equal(cardMeta(result).facts?.verification, 'unknown');
    }
  }
});

test('QL-41 同版静态覆盖不可抹掉真实输入、执行或传输缺口', () => {
  const reading = { scope: 'project', execution: 'completed', coverage: 'complete', verification: 'not-run' };
  for (const change of [
    (_wire, run) => { run.data.qualityInputs = { missing: ['无法读取配置'] }; },
    (wire, _run) => { wire.report.gaps = [{ kind: 'error', text: '顶部报告补记的失败' }]; },
    (_wire, run) => { run.report.coverage.push({ id: 'rule', status: 'failed' }); },
    (_wire, run) => { run.errors.push('parse failed'); },
    (wire, _run) => { wire.data.truncated = true; },
  ]) {
    const result = cliScanProjection(reading, change);
    assert.notEqual(result.facts.coverage, 'complete');
    assert.equal(result.facts.comparisonKey, undefined);
    assert.equal(reportView.previewCount(cardMeta(result)), undefined);
  }
});

test('QL-15/17/41 当前 CLI 工程与默认单文件扫描：同范围可比、跨范围不可比，运行证据另列', async t => {
  const temp = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-dsh-cli-')));
  t.after(() => fs.rm(temp, { recursive: true, force: true }));
  const root = path.join(temp, 'project'), cli = path.join(temp, 'quallens.mjs');
  const file = 'entry/src/main/ets/components/ResourceLabExamples.ets';
  const fixture = path.resolve('packages/QualLensDebugKit');
  // 只在隔离目录扫描登记的工程输入，CLI 的本地回执不会写入共享验证工程。
  for (const name of ['build-profile.json5', 'AppScope/app.json5', 'oh-package.json5', 'oh-package-lock.json5',
    'hvigorfile.ts', 'entry/oh-package-lock.json5', file, 'entry/src/main/resources/base/profile',
    'entry/src/main/resources/base/element', ...['entry', 'debugkit', 'largefixture'].flatMap(m =>
      [m + '/oh-package.json5', m + '/src/main/module.json5'])]) {
    await fs.mkdir(path.dirname(path.join(root, name)), { recursive: true });
    await fs.cp(path.join(fixture, name), path.join(root, name), { recursive: true });
  }
  const { build } = createRequire(path.resolve('package.json'))('esbuild');
  await build({ entryPoints: ['packages/cli/src/main.ts'], outfile: cli, bundle: true, platform: 'node',
    format: 'esm', target: 'node22',
    banner: { js: 'import { createRequire as __r } from "node:module"; const require = __r(import.meta.url);' } });
  try { discoverParser(); }
  catch (error) {
    if (!String(error).includes('PARSER_MISSING')) throw error;
    // 无 SDK 分线也走真实 CLI：必须返回缺口，DSH 不得生成范围可比或修复结论。
    const run = spawnSync(process.execPath, [cli, 'scan', '--project', root, '--format', 'json'], { cwd: root,
      encoding: 'utf8', maxBuffer: 8 << 20, timeout: 45000,
      env: { ...process.env, HOME: temp, QUALLENS_HOME: path.join(temp, 'home'), QUALLENS_MEMORY_EXTRACTION: 'off' } });
    assert.ifError(run.error);
    assert.equal(run.status, 2);
    const wire = normalization.parseEnvelope(run.stdout);
    assert.match(wire.missing.join(' '), /PARSER_MISSING|ETS.*解析器/);
    const meta = cardMeta(normalizeScan(wire, { root, scope: 'project', maxFindings: 1 }));
    assert.notEqual(meta.facts.coverage, 'complete');
    assert.equal(meta.facts.comparisonKey, undefined);
    assert.equal(reportView.previewCount(meta), undefined);
    t.diagnostic('无 SDK：缺证退出与禁止比较已实测；完整扫描对照由 SDK 分线执行。');
    return;
  }
  const project = [], single = [];
  for (const [scope, list] of [['project', project], ['file', single]]) {
    for (const maxFindings of [1, 5]) {
      const stdout = execFileSync(process.execPath, [cli, 'scan', '--project', root, '--format', 'json',
        ...(scope === 'file' ? ['--file', file] : [])], { cwd: root, encoding: 'utf8', maxBuffer: 8 << 20,
        timeout: 45000, env: { ...process.env, HOME: temp, QUALLENS_HOME: path.join(temp, 'home'), QUALLENS_MEMORY_EXTRACTION: 'off' } });
      const wire = normalization.parseEnvelope(stdout);
      assert.equal(wire.report.reading.coverage, 'complete', JSON.stringify(wire.missing));
      const boundaries = wire.report.coverage.flatMap(row => row.missing ?? []);
      assert.ok(boundaries.some(note => note.includes('Trace')) && boundaries.some(note => note.includes('最终 HAP')));
      const result = normalizeScan(wire, { root, scope, maxFindings }), meta = cardMeta(result);
      const safe = wire.data.data.findings.filter(row => row.fixCapability === 'safe-local').length;
      assert.ok(safe > 0);
      assert.equal(meta.facts.coverage, 'complete', scope);
      assert.equal(reportView.previewCount(meta), safe);
      assert.match(meta.facts.comparisonKey, /^[a-f0-9]{64}$/);
      assert.equal(meta.facts.verification, 'not-run');
      assert.ok(meta.facts.evidenceGaps.some(text => text.includes('Trace')));
      assert.ok(meta.facts.evidenceGaps.some(text => text.includes('最终 HAP')));
      assert.match(renderResult(result), /静态范围覆盖：完整/);
      assert.match(renderResult(result), /最终 HAP/);
      list.push(meta);
    }
    assert.equal(diffCards(list[0], list[1])?.findings, 0);
    assert.equal(reportView.comparableTrend(list[1], [list[0]]).length, 2);
  }
  assert.equal(diffCards(project[0], single[0]), undefined);
  // 同一真实输入只前移一行，重新运行 CLI 并经过 DSH 的有界样本投影。
  const sourceFile = path.join(root, file);
  await fs.writeFile(sourceFile, '\n' + await fs.readFile(sourceFile, 'utf8'));
  const shifted = execFileSync(process.execPath, [cli, 'scan', '--project', root, '--file', file, '--format', 'json'],
    { cwd: root, encoding: 'utf8', maxBuffer: 8 << 20, timeout: 45000,
      env: { ...process.env, QUALLENS_HOME: path.join(temp, 'home'), QUALLENS_MEMORY_EXTRACTION: 'off' } });
  const current = cardMeta(normalizeScan(normalization.parseEnvelope(shifted), { root, scope: 'file', maxFindings: 1 }));
  const delta = diffCards(single[0], current);
  assert.equal(current.findings[0].line, single[0].findings[0].line + 1);
  assert.equal(delta?.findings, 0);
  assert.equal(delta?.sample.moved, 1);
  assert.equal(delta.sample.added + delta.sample.removed, 0);
});

test('QL-41 compact diagnosis receives the same CLI reading without manufacturing severity for omitted findings', () => {
  const report = { schemaVersion: 'quallens.task-report/1.0', kind: 'diagnosis', taskId: 'diag-1', status: 'completed',
    execution: { cancelled: false, truncated: false }, coverageSummary: { checked: 1, total: 1, missing: 0 },
    verification: { status: 'partial' }, reading: { scope: 'changed', execution: 'completed', coverage: 'complete', verification: 'partial' } };
  const wire = decorateCliResult({ schemaVersion: '1.0', status: 'completed', code: 'OK', missing: [],
    data: { data: { schemaVersion: 'quallens.diagnosis/1', status: 'completed', findings: [findingAt(0)], coverage: [{ id: 'scan', status: 'completed' }],
      truncation: { findings: 4, evidence: 0, evidenceChars: 0 }, report } } });
  const result = normalizeDiagnose(normalization.parseEnvelope(JSON.stringify(wire)), reportOptions);
  assert.deepEqual([result.facts.scope, result.facts.coverage, result.verification, result.facts.total, result.facts.high],
    ['changed', 'partial', 'partial', 5, undefined]);
});

test('QL-41 a decorated report cannot erase an inner cancelled execution or transport truncation', () => {
  const success = { scope: 'project', coverage: 'complete', execution: 'completed', verification: 'verified' };
  for (const marker of ['cancelled', 'truncated']) {
    const result = cliScanProjection(success, (_wire, run) => { run.report.execution[marker] = true; });
    assert.notEqual(result.facts?.coverage, 'complete', marker);
    assert.equal(marker === 'cancelled' ? result.status : result.truncated, marker === 'cancelled' ? 'cancelled' : true);
    assert.notEqual(result.verification, 'verified');
    assert.equal(result.facts?.comparisonKey, undefined);
  }
  const limitedCoverage = cliScanProjection({ ...success, coverage: 'partial' }, (wire, run) => {
    wire.report.verification.status = run.report.verification.status = 'verified';
  });
  assert.deepEqual([limitedCoverage.facts.coverage, limitedCoverage.verification], ['partial', 'verified'],
    'a genuine retest receipt is independent of incomplete coverage, absent transport failure or truncation');
  const clippedDiagnosis = normalizeDiagnose({ schemaVersion: '1.0', status: 'completed', code: 'OK', data: {
    truncated: true, data: { status: 'completed', findings: [findingAt(0)],
      truncation: { findings: 0, evidence: 0, evidenceChars: 0 }, coverage: [{ id: 'scan', status: 'completed' }] },
  } }, reportOptions);
  assert.deepEqual([clippedDiagnosis.facts.coverage, clippedDiagnosis.facts.total, clippedDiagnosis.facts.high],
    ['partial', undefined, undefined], 'the compact producer cannot account for later transport truncation');
});

test('QL-44 overlapping rules retain both IDs; remediation actions are counted before either DSH sample limit', () => {
  const run = scanRunFixture(12);
  const rows = run.findings.map((f, i) => ({ ...f, id: 'example-' + i }));
  Object.assign(rows[0], { ruleId: 'ARKUI-KEY-SERIALIZATION' });
  Object.assign(rows[1], { ruleId: 'ARKUI-RENDER-SERIALIZATION', range: rows[0].range });
  const summary = scanActionSummary(rows);
  assert.deepEqual([summary.rawFindingCount, summary.actionCount], [12, 11]);
  for (const limit of [1, 10]) {
    const result = cliScanProjection(undefined, (_wire, target) => {
      target.findings = rows;
      target.data.actionSummary = summary;
    }, { ...reportOptions, maxFindings: limit });
    const card = cardMeta(result);
    assert.deepEqual([result.counts.rawFindingCount, result.counts.actionCount, result.facts.total, result.findings.length,
      card.facts.total, card.facts.actionCount, card.findings.length], [12, 11, 12, limit, 12, 11, Math.min(5, limit)]);
    if (limit > 1) assert.deepEqual(result.findings.slice(0, 2).map(f => [f.id, f.ruleId]), rows.slice(0, 2).map(f => [f.id, f.ruleId]));
    assert.match(renderResult(result), /原始发现：12.*整改行动：11/);
    assert.equal(JSON.stringify(card).includes('primaryFindingId'), false, 'groups are not copied to the card');
  }
});

test('QL-44 compact producer totals need no groups; truncated rows never become a full breakdown', () => {
  const result = cliScanProjection(undefined, (wire, run) => {
    wire.status = run.status = 'incomplete';
    wire.report.execution.truncated = run.report.execution.truncated = true;
    run.findings = [findingAt(1), findingAt(3)];
    run.data.actionSummary = { rawFindingCount: 95, actionCount: 61 };
  }, { ...reportOptions, maxFindings: 1 });
  assert.deepEqual([result.counts.findings, result.counts.rawFindingCount, result.counts.actionCount, result.counts.returned],
    [95, 95, 61, 1]);
  const facts = cardMeta(result).facts;
  assert.deepEqual([facts.total, facts.actionCount, facts.high, facts.safeLocal, facts.coverage],
    [95, 61, undefined, undefined, 'partial']);
  assert.doesNotMatch(result.summary, /发现 2 项/, 'the sample size is not a headline total');
});

test('QL-44 missing, stale or malformed action totals stay unknown, including old zero-finding reports', () => {
  const cases = [undefined, {}, { groups: [] }, { rawFindingCount: 8, actionCount: 9 },
    { rawFindingCount: 8, actionCount: 0.5 }, { rawFindingCount: 7, actionCount: 5 },
    { rawFindingCount: 9, actionCount: 5 }, { rawFindingCount: 8, actionCount: '3' },
    { rawFindingCount: Number.MAX_SAFE_INTEGER + 1, actionCount: 1 }];
  for (const summary of cases) {
    const result = cliScanProjection(undefined, (_wire, run) => { run.data.actionSummary = summary; });
    assert.equal(result.facts.total, 8);
    assert.equal(result.counts.actionCount, undefined);
    assert.match(renderResult(result), /原始发现：8.*整改行动：未知/);
  }
  for (const hasSummary of [false, true]) {
    const empty = cliScanProjection(undefined, (_wire, run) => {
      run.findings = [];
      if (hasSummary) run.data.actionSummary = { rawFindingCount: 0, actionCount: 0 };
    });
    assert.equal(cardMeta(empty).facts.actionCount, hasSummary ? 0 : undefined);
  }
});

test('QL-15/41 different scope, legacy evidence and non-complete executions never show improvement', () => {
  const run = scanRunFixture(95), before = scanCard(run);
  const empty = { ...run, findings: [] };
  const legacy = { v: 2, op: 'scan', status: 'completed', project: before.project, counts: { findings: 0 }, findings: [] };
  for (const after of [legacy, scanCard(empty, { ...reportOptions, root: '/other' }),
    scanCard({ ...empty, environment: { ...run.environment, product: 'tablet' } }),
    scanCard({ ...empty, environment: { ...run.environment, contextHash: 'f'.repeat(64) } }),
    scanCard({ ...empty, scope: ['Detail.ets'] }),
    scanCard({ ...empty, data: { scanScope: 'current-file' } }, { ...reportOptions, scope: 'file' }),
    scanCard({ ...empty, missing: ['missing SDK'] }), scanCard({ ...empty, environment: {} }),
    scanCard({ ...empty, report: { ...run.report, execution: { cancelled: true, truncated: false } } }),
    ...['failed', 'cancelled', 'incomplete'].map(state => scanCard(empty, reportOptions, state))]) {
    assert.equal(diffCards(before, after), undefined);
    assert.equal(diffCards(after, before), undefined);
  }
});

test('QL-15 comparable reports use full totals but label the bounded sample separately', () => {
  const before = scanCard(scanRunFixture(95)), after = scanCard(scanRunFixture(91), { ...reportOptions, maxFindings: 2 });
  const diff = diffCards(before, after);
  assert.equal(diff?.findings, -4);
  assert.deepEqual(diff.sample, { before: 3, after: 2, added: 0, removed: 1 });
  assert.equal(diff.removed, undefined, 'a sample difference is not an archive removal');
  assert.equal(after.facts.total, 91);
  assert.equal(after.facts.verification, 'not-run');
});

test('QL-16/17 full severity and fix capabilities are independent of each other and the first three findings', () => {
  const run = scanRunFixture(8);
  run.findings[6] = { ...findingAt(6), severity: 'high' };
  const manual = scanCard(run);
  assert.equal(manual.facts?.high, 1);
  assert.equal(manual.facts.safeLocal, 0);
  assert.equal(manual.facts.manual, 8);
  run.findings[7] = { ...findingAt(7), fixCapability: 'safe-local',
    fixPlan: { file: 'Index.ets', edits: [{ expectedText: 'x', newText: '' }] } };
  const mixed = scanCard(run);
  assert.deepEqual([mixed.facts.high, mixed.facts.manual, mixed.facts.safeLocal], [1, 7, 1]);
  assert.ok(mixed.findings.every(row => row.fixCapability === 'manual'));
  assert.equal(scanCard({ ...run, findings: undefined }).facts?.high, undefined);
  assert.equal(scanCard({ ...run, findings: [ { ...findingAt(1), fixCapability: undefined } ] }).facts?.safeLocal, undefined);
});

test('QL-16/41 compact diagnosis explicitly omitted findings are not a full risk or capability census', () => {
  const result = normalizeDiagnose({ schemaVersion: '1.0', code: 'INCOMPLETE', status: 'incomplete', data: {
    status: 'incomplete', findings: [findingAt(0)], truncation: { findings: 17, evidence: 0, evidenceChars: 0 },
    coverage: [{ id: 'scan', status: 'completed' }], missing: ['output bounded'] } }, reportOptions);
  const meta = cardMeta(result);
  assert.equal(meta.facts?.total, 18);
  assert.equal(meta.facts.high, undefined);
  assert.equal(meta.facts.safeLocal, undefined);
  assert.equal(meta.facts.coverage, 'partial');
  assert.equal(meta.facts.verification, 'unknown', '缺少复验回执不表示未执行');
  assert.equal(result.counts.findings, 18, 'tool result and card agree on the total');
  assert.equal(result.counts.high, undefined);
});

test('QL-16/41 failed envelope takes precedence over inner completed scan; no invented coverage on transport failure', () => {
  assert.equal(scanCard(scanRunFixture(0), reportOptions, 'failed').status, 'failed');
  const failed = normalizeScan({ schemaVersion: '1.0', status: 'failed', code: 'IO', data: null,
    missing: ['read failed'] }, { ...reportOptions, scope: 'file' });
  assert.deepEqual(failed.coverage, []);
  assert.deepEqual(failed.gaps, ['read failed']);
  assert.equal(cardMeta(failed).facts?.total, undefined);
  assert.equal(failed.counts.high, undefined);
});

test('QL-16/17 overview distinguishes execution, risk and preview eligibility without treating legacy zeros as evidence', () => {
  const run = scanRunFixture(2);
  const clean = scanCard(run);
  const check = (meta, key, preview) => {
    assert.equal(reportView.nextStepKey(meta), key);
    assert.equal(reportView.previewCount(meta), preview);
  };
  check(clean, 'overview.suggestClean', 0);
  check({ ...clean, op: 'status' }, 'overview.suggestScan', undefined);
  check({ ...clean, facts: undefined }, 'overview.suggestUnknown', undefined);
  check({ ...clean, status: 'failed' }, 'overview.suggestFailed', undefined);
  check({ ...clean, status: 'cancelled' }, 'overview.suggestCancelled', undefined);
  run.findings[1].severity = 'high';
  check(scanCard(run), 'overview.suggestHigh', 0);
  check(scanCard({ ...run, missing: ['partial'] }), 'overview.suggestGaps', undefined);
  check(scanCard({ ...run, findings: [...run.findings, { ...findingAt(2), fixCapability: 'safe-local' }] }),
    'overview.suggestHigh', 1);
  const partial = scanCard({ ...run, status: 'incomplete' });
  assert.deepEqual(reportView.comparableTrend(clean, [scanCard(run), partial, scanCard(run)]), [2, 2]);
  assert.deepEqual(reportView.comparableTrend(partial, [clean]), []);
});

test('QL-16 official checks find high severity outside the returned sample; display truncation is not failed coverage', () => {
  const findings = [...Array.from({ length: 7 }, (_, i) => findingAt(i)), { ...findingAt(8), severity: 'high' }];
  const meta = cardMeta(normalizeCheck({ status: 'completed', code: 'OK', data: { data: {
    findings, lint: { status: 'completed', truncated: false } } } }, { ...reportOptions, action: 'official' }));
  assert.equal(meta.facts?.high, 1);
  assert.equal(reportView.nextStepKey(meta), 'overview.suggestHigh');
});

test('QL-16 a core risk dimension with checked files is evaluated, not a missing SDK or an auto-fix', () => {
  const run = scanRunFixture(1);
  run.findings[0].severity = 'high';
  run.data.qualityDimensions = [{ id: 'rules', status: 'risk', checkedFiles: ['Index.ets'], missing: [], findingIds: ['f'] }];
  run.report.coverage = [{ id: 'rules', status: 'partial', checkedFiles: 1, totalFiles: 1, missing: [], findingIds: ['f'] }];
  assert.equal(reportView.nextStepKey(scanCard(run)), 'overview.suggestHigh');
  run.data.qualityDimensions[0].missing = ['SDK'];
  assert.equal(reportView.nextStepKey(scanCard(run)), 'overview.suggestGaps');
});

test('QL-16/41 a missing last dimension beyond display bounds and empty legacy coverage cannot prove zero risk', () => {
  const run = scanRunFixture(0);
  run.report.coverage = Array.from({ length: 24 }, (_, i) => ({
    id: 'dimension-' + i, status: i === 23 ? 'missing' : 'checked',
  }));
  const meta = scanCard(run);
  assert.ok(meta.coverage.length <= 6);
  assert.equal(meta.facts.coverage, 'partial');
  const unmeasured = scanCard({ ...run, scope: [], report: { coverageSummary: {} } });
  assert.equal(reportView.nextStepKey(unmeasured), 'overview.suggestUnknown');
  const transport = normalizeCheck({ status: 'failed', code: 'IO', data: null }, { ...reportOptions, action: 'official' });
  assert.equal(transport.counts.total, undefined);
  assert.doesNotMatch(transport.summary, /0 条诊断/);
});

test('QL-41 reprojecting stored facts keeps only valid bounded counts and never trusts an unbacked zero', () => {
  const result = normalizeScan({ status: 'completed', code: 'OK', data: scanRunFixture(2) }, reportOptions);
  const meta = cardMeta({ ...result, facts: { coverage: 'complete', high: 0, safeLocal: 999999,
    unexpected: 'unbounded'.repeat(4000), comparisonKey: 'invalid' } });
  assert.equal(meta.facts?.high, undefined);
  assert.equal(meta.facts?.safeLocal, undefined);
  assert.equal(meta.facts?.comparisonKey, undefined);
  assert.doesNotMatch(JSON.stringify(meta), /unbounded/);
});

test('DSH card keeps the poster render path and the report preview grading', () => {
  // A poster variant names its SVG/HTML through `artifact`/`htmlArtifact`; the
  // panel needs those paths to draw a thumbnail and open the render.
  const poster = { operation: 'assets', status: 'completed', code: 'OK', summary: 'poster',
    project: { root: '/p' }, counts: { variants: 1 }, coverage: [], findings: [], gaps: [], artifacts: [],
    details: { action: 'poster', validation: { status: 'passed', missing: [] }, variants: [{
      id: 'phone-1-light', device: 'phone', theme: 'light',
      artifact: { role: 'svg', path: '.quallens/artifacts/assets/x/a.svg' },
      htmlArtifact: { role: 'html', path: '.quallens/artifacts/assets/x/a.html' },
    }] } };
  const card = cardMeta(poster);
  assert.equal(card.assets.variants[0].path, '.quallens/artifacts/assets/x/a.svg');
  assert.equal(card.assets.variants[0].html, '.quallens/artifacts/assets/x/a.html');

  assert.equal(prefersBrowserPreview('.quallens/reports/design.html'), true);
  assert.equal(prefersBrowserPreview('.quallens/dsh/assets/phone/a.png'), true);
  assert.equal(prefersBrowserPreview('.quallens/dsh/results/check.json'), false);
  assert.equal(reportUrl('http://127.0.0.1:1', '/p', '.quallens/a.html'),
    'http://127.0.0.1:1/api/quallens/report?root=%2Fp&path=.quallens%2Fa.html');
  assert.equal(reportUrl(undefined, '/p', 'a.html'), undefined);
  assert.equal(reportUrl('http://h', undefined, 'a.html'), undefined);
});

test('DSH Desktop 在应用内预览报告，网页版保留浏览器入口，其他文件交给文件查看器', () => {
  assert.equal(typeof reportPreview.reportPreviewTarget, 'function', '需要可区分 Desktop 的预览入口');
  const pick = reportPreview.reportPreviewTarget;
  const desktop = { protocol: 'dsh-app:', hostname: 'app' };
  const report = '.quallens/a #.html';
  assert.deepEqual(pick(report, desktop, 'file'), { kind: 'desktop', media: 'html' });
  assert.deepEqual(pick('.quallens/poster.svg', desktop), { kind: 'desktop', media: 'image' });
  assert.deepEqual(pick(report, { protocol: 'https:', hostname: 'example.test' }), { kind: 'browser' });
  assert.deepEqual(pick(report, { protocol: 'https:', hostname: 'example.test' }, 'file'), { kind: 'file' });
  assert.deepEqual(pick('.quallens/readme.md', desktop), { kind: 'file' });
});

test('DSH Desktop 通过当前已认证应用读取受管报告，拒绝缺失和媒体类型错误', async () => {
  assert.equal(typeof reportPreview.readDesktopReport, 'function', '需要认证通道读取报告');
  const signal = AbortSignal.timeout(4000);
  const original = globalThis.fetch;
  const html = { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': "default-src 'none'" };
  let response = new Response('<h1>报告</h1>', { headers: html });
  const requests = [];
  globalThis.fetch = async (url, init) => { requests.push({ url, ...init }); return response; };
  try {
    const asset = await reportPreview.readDesktopReport('/work/app', '.quallens/a #.html', 'html', signal);
    assert.equal(await asset.text(), '<h1>报告</h1>');
    assert.equal(requests[0].url, '/api/quallens/report?root=%2Fwork%2Fapp&path=.quallens%2Fa%20%23.html');
    assert.equal(requests[0].credentials, 'same-origin');
    assert.equal(requests[0].redirect, 'error');
    assert.equal(requests[0].signal, signal);
    response = new Response('missing', { status: 404 });
    await assert.rejects(reportPreview.readDesktopReport('/work/app', '.quallens/a.html', 'html', signal));
    response = new Response('{}', { headers: { ...html, 'content-type': 'application/json' } });
    await assert.rejects(reportPreview.readDesktopReport('/work/app', '.quallens/a.html', 'html', signal));
    response = new Response('<h1>报告</h1>', { headers: { 'content-type': 'text/html' } });
    await assert.rejects(reportPreview.readDesktopReport('/work/app', '.quallens/a.html', 'html', signal));
  } finally { globalThis.fetch = original; }
});

test('DSH crash_collect projects the capture document instead of zeros', () => {
  const envelope = { schemaVersion: '1.0', status: 'incomplete', code: 'INCOMPLETE', data: { data: {
    capturedAt: '2026-11-13T11:49:13.406Z', device: 'SYNTHETIC_DEVICE', bundleName: 'io.demo',
    outputDir: '/project/.quallens/crash/2026-11-13T11-49-11-976Z',
    faultlogs: [], hilog: { name: 'hilog.txt', bytes: 4096, lines: 12, bundleLines: 12, windowSeconds: 600, truncated: false },
    bundleDump: { name: 'bundle.txt', bytes: 22859 },
    deviceFields: { 'const.product.model': 'HBN-AL80', 'const.ohos.apiversion': '26' },
    missing: ['未找到与 bundle 匹配的 faultlog'],
  } } };
  const result = normalizeDevice(envelope, { root: '/project', action: 'crash_collect', maxFindings: 20 });
  assert.equal(result.status, 'incomplete');
  assert.equal(result.counts.faultlogs, 0);
  assert.equal(result.counts.bytes, 4096 + 22859);
  assert.equal(result.items.length, 2);
  assert.equal(result.items[0].id, 'hilog.txt');
  assert.match(result.summary, /hilog 4096 B · 12 行 \/ 本应用 12 行 · 最近 10 分钟/);
  assert.deepEqual(result.gaps, ['未找到与 bundle 匹配的 faultlog']);
  assert.equal(result.details.hilog.lines, 12);
  assert.equal(result.details.hilog.bundleLines, 12);
  assert.equal(result.details.hilog.windowSeconds, 600);
  const card = cardMeta(result);
  assert.equal(card.device.hilogLines, 12);
  assert.equal(card.device.hilogBundleLines, 12);
  assert.equal(card.device.hilogWindowSeconds, 600);
  assert.equal(result.details.outputDir, '/project/.quallens/crash/2026-11-13T11-49-11-976Z');
  assert.equal(result.details.deviceFields['const.ohos.apiversion'], '26');
  assert.match(renderResult(result), /设备崩溃采集/);

  const missingWindow = normalizeDevice({ schemaVersion: '1.0', status: 'incomplete', code: 'INCOMPLETE', data: { data: {
    faultlogs: [], hilog: { name: 'hilog.txt', bytes: 12 }, missing: [],
  } } }, { root: '/project', action: 'crash_collect', maxFindings: 20 });
  assert.ok(missingWindow.gaps.includes('hilog 未回传行数'));
  assert.ok(missingWindow.gaps.includes('hilog 未回传本应用命中行数'));
  assert.ok(missingWindow.gaps.includes('hilog 未回传时间窗'));
  assert.equal(missingWindow.details.hilog.lines, null);
});

test('DSH UI design projects the rendered design and the requirement check', () => {
  const generate = normalizeUiDesign({ schemaVersion: '1.0', status: 'completed', code: 'OK', data: { data: {
    designId: 'design-1234', version: 2, parentDesignId: 'design-0000', title: '设备巡检',
    options: { devices: ['phone', 'tablet'], scope: 'suite', theme: 'system', style: 'native', palette: 'harmony', locale: 'zh-CN' },
    assumptions: ['数据来自现有接口'], compliance: [{ id: 'DS-1', status: 'covered' }, { id: 'DS-2', status: 'gap' },
      { id: 'DS-3', status: 'needs-device-verification' }],
    pages: [{ id: 'home', title: '巡检概览', pageType: 'dashboard', primaryTask: '一屏看清', states: ['加载中'] }],
    artifactsRoot: '.quallens/artifacts/ui-design/design-1234',
    artifacts: [
      { role: 'html', path: '.quallens/artifacts/ui-design/design-1234/ui-design.html' },
      { role: 'html', path: '.quallens/artifacts/ui-design/design-1234/ui-design-doc.html' },
      { role: 'markdown', path: '.quallens/artifacts/ui-design/design-1234/ui-design.md' },
      { role: 'json', path: '.quallens/artifacts/ui-design/design-1234/ui-design-spec.json' },
    ],
  } } }, { root: '/project', action: 'generate' });
  assert.equal(generate.operation, 'ui_design');
  assert.equal(generate.counts.pages, 1);
  assert.equal(generate.counts.devices, 2);
  assert.equal(generate.counts.complianceGaps, 1);
  assert.match(generate.summary, /第 2 版 · phone\+tablet/);
  assert.equal(generate.details.html, '.quallens/artifacts/ui-design/design-1234/ui-design.html');
  assert.equal(generate.details.doc, '.quallens/artifacts/ui-design/design-1234/ui-design-doc.html');
  assert.equal(generate.details.markdown, '.quallens/artifacts/ui-design/design-1234/ui-design.md');
  // The card keeps the same shape the panel reads.
  const card = cardMeta(generate);
  assert.equal(card.ui.designId, 'design-1234');
  assert.equal(card.ui.pages[0].title, '巡检概览');
  assert.equal(card.ui.gaps, 1);
  assert.equal(card.ui.pendingDevice, 1);

  const brief = normalizeUiDesign({ schemaVersion: '1.0', status: 'incomplete', code: 'INCOMPLETE', data: { data: {
    complete: false, missing: ['product', 'target'], guidance: '还需要补充', template: '【产品/场景】', inferredScope: 'single',
  } } }, { root: '/project', action: 'brief' });
  assert.equal(brief.status, 'incomplete');
  assert.match(brief.summary, /缺 2 项/);
  assert.deepEqual(brief.gaps, ['缺少产品/场景', '缺少目标用户']);
  assert.equal(brief.details.template, '【产品/场景】');
});

test('project checks leave test and fixture code out', () => {
  for (const path of [
    'debugkit/src/ohosTest/ets/test/RuntimePlatform.test.ets',
    'entry/src/main/ets/pages/Index.test.ets',
    'entry/src/ohosTest/ets/test/List.test.ets',
    'common/src/main/ets/mocks/DeviceMock.ets',
    'largefixture/src/main/ets/generated/LargeFixture0001.ets',
  ]) {
    assert.equal(isTestPath(path), true, path);
  }
  for (const path of [
    'entry/src/main/ets/pages/Index.ets',
    'entry/src/main/ets/components/LabExamples.ets',
    'debugkit/src/main/ets/DebugOverlay.ets',
  ]) assert.equal(isTestPath(path), false, path);
});

test('quality exclusion config matches paths and globs, and rejects unsafe entries', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-exclude-'));
  const write = (value) => fs.writeFile(path.join(root, '.quallens', 'quality-exclude.json'),
    typeof value === 'string' ? value : JSON.stringify(value));
  try {
    await fs.mkdir(path.join(root, '.quallens'), { recursive: true });
    const missing = await readQualityExclude(root);
    assert.equal(missing.present, false);
    assert.equal(missing.gap, undefined);

    await write({
      schemaVersion: 'quallens.quality-exclude/1.0',
      paths: ['entry/src/main/ets/components/LabExamples.ets'],
      globs: ['**/*LabExamples.ets'],
      reasons: {
        'entry/src/main/ets/components/LabExamples.ets': 'FaultLab 对照页',
        '**/*LabExamples.ets': '风险样例',
      },
    });
    const loaded = await readQualityExclude(root);
    assert.equal(loaded.present, true);
    assert.equal(loaded.gap, undefined);
    assert.equal(isExcludedPath('entry/src/main/ets/components/LabExamples.ets', loaded.config), true);
    assert.equal(isExcludedPath('entry/src/main/ets/components/ResourceLabExamples.ets', loaded.config), true);
    assert.equal(isExcludedPath('entry/src/main/ets/components/Index.ets', loaded.config), false);

    await write('{bad json');
    const invalid = await readQualityExclude(root);
    assert.match(invalid.gap ?? '', /排除清单无法读取/);

    await write({ schemaVersion: 'quallens.quality-exclude/1.0', paths: ['../escape.ets'] });
    const traversal = await readQualityExclude(root);
    assert.match(traversal.gap ?? '', /不能包含 \.\./);

    await write({ schemaVersion: 'quallens.quality-exclude/1.0', globs: ['/tmp/*.ets'] });
    const absolute = await readQualityExclude(root);
    assert.match(absolute.gap ?? '', /绝对路径/);

    await write({ schemaVersion: 'quallens.quality-exclude/1.0', globs: ['[z-a]'] });
    const badGlob = await readQualityExclude(root);
    assert.match(badGlob.gap ?? '', /glob 字符类无效/);
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

test('DSH capture projects image files and reports a short series', () => {
  const envelope = { schemaVersion: '1.0', status: 'completed', code: 'OK', missing: [], data: { data: {
    device: { name: 'Pixel', serial: 'emulator-5554', kind: 'emulator' },
    directory: '.quallens/captures/abc',
    files: [
      { file: '.quallens/captures/abc/01-first-launch.png', bytes: 2048, kind: 'permission-or-home' },
      { file: '.quallens/captures/abc/02-home.png', bytes: 2048, kind: '首页' },
    ],
    toolchainIdentity: 'identity',
  } } };
  const result = normalizeDevice(envelope, { root: '/project', action: 'capture', maxFindings: 20 });
  assert.equal(result.operation, 'device');
  assert.equal(result.counts.images, 2);
  assert.equal(result.items[0].id, '.quallens/captures/abc/01-first-launch.png');
  assert.ok(result.gaps.some(gap => /只抓到 2 张/.test(gap)));
  assert.ok(result.nextActions.some(action => /labels/.test(action)));
});

test('DSH widens the CLI approval window for the agent round trip', async () => {
  const fs = await import('node:fs/promises');
  const service = await fs.readFile('packages/dsh-plugin/src/service.ts', 'utf8');
  // 批准请求要先经过 Agent UI，再回写到 PTY；CLI 默认 60s 常在用户点击前就过期。
  // The DSH card must share the CLI deadline, otherwise an ignored card outlives the CLI window.
  assert.match(service, /const approvalTtlMs = Math\.min\(240000, Math\.max\(60000, timeoutMs - 60000\)\)/);
  assert.match(service, /QUALLENS_APPROVAL_TTL_MS: String\(approvalTtlMs\)/);
  assert.match(service, /APPROVAL_TIMEOUT/);
  assert.match(service, /DSH 审批超时/);
  const approval = await fs.readFile('packages/cli/src/approval.ts', 'utf8');
  assert.match(approval, /process\.env\.QUALLENS_APPROVAL_TTL_MS/);
  assert.match(approval, /expiresAt: Date\.now\(\) \+ APPROVAL_TTL_MS/);
});

test('DSH panel contract: every tool has a card label and the tab strip is fixed', async () => {
  const fs = await import('node:fs/promises');
  const tools = await fs.readFile('packages/dsh-plugin/src/tools.ts', 'utf8');
  const names = [...tools.matchAll(/name: '(quallens_[a-z_]+)'/g)].map(match => match[1]);
  assert.ok(names.length >= 13, `expected at least 13 tools, found ${names.length}`);
  // Every tool's card title comes from `op.<operation>`; a missing key would
  // render the raw key instead of a name.
  for (const name of names) {
    const op = name.replace('quallens_', '').replace(/([a-z])([A-Z])/g, '$1_$2').toLowerCase();
    assert.ok(zh[`op.${op}`], `missing zh label for ${name}`);
    assert.ok(en[`op.${op}`], `missing en label for ${name}`);
  }
  // The six tabs the user approved, in order.
  assert.deepEqual(['overview', 'ui', 'design', 'assets', 'device', 'appgallery'].map(key => zh[`tab.${key}`]),
    ['概览', 'UI 设计', '审阅', '素材', '设备', '上架']);
  for (const key of ['overview', 'ui', 'design', 'assets', 'device', 'appgallery'])
    assert.ok(en[`tab.${key}`], `missing en tab ${key}`);
  // Hydration offers one read per persisted operation, ui_design included.
  assert.ok(RESULT_OPERATIONS.includes('ui_design'));
});

test('DSH card v2 declares an intent for every operation and falls back safely', async () => {
  const operations = ['status', 'scan', 'query', 'diagnose', 'govern', 'deep', 'design_review', 'appgallery',
    'assets', 'device', 'heavy', 'check', 'ui_design'];
  const intents = new Set(['findings', 'timeline', 'diff', 'tree', 'preview', 'metrics', 'empty', 'text']);
  const base = { schemaVersion: 'quallens.dsh-result/1.0', operation: 'scan', status: 'completed', code: 'OK',
    summary: 's', counts: {}, findings: [], coverage: [], gaps: [], items: [], artifacts: [], details: {},
    verification: { status: 'not-run' }, truncated: false };
  for (const operation of operations) {
    const card = cardMeta({ ...base, operation });
    assert.equal(card.v, 2, `${operation} card version`);
    assert.ok(intents.has(card.intent), `${operation} missing intent`);
    assert.ok(Array.isArray(card.rows), `${operation} rows`);
  }
  assert.equal(cardIntent({ ...base, status: 'failed' }), 'text');
  assert.equal(cardIntent({ ...base, status: 'completed' }), 'empty');
  assert.equal(cardIntent({ ...base, findings: [{ ruleId: 'R' }] }), 'findings');
});

test('DSH result projects shared plan/execute/verify stages from CLI report', () => {
  const envelope = { schemaVersion: '1.0', status: 'completed', code: 'OK', missing: [], data: { data: {
    status: 'completed', findings: [], missing: [], errors: [], scope: [],
    report: { summary: '扫描完成', stages: [
      { id: 'plan', status: 'done' }, { id: 'execute', status: 'done' },
      { id: 'verify', status: 'skipped', detail: 'not-run' } ] } } } };
  const result = normalizeScan(envelope, { root: '/project', maxFindings: 20 });
  assert.deepEqual(result.stages.map(stage => [stage.id, stage.status]),
    [['plan', 'done'], ['execute', 'done'], ['verify', 'skipped']]);
  assert.equal(result.stages[2].detail, 'not-run');
  assert.match(renderResult(result), /阶段：plan 完成 → execute 完成 → verify 跳过/);
});

test('DSH M3 tool surface adds read-only preflight, evidence, skill/fault preflight and task control', async () => {
  const tools = await fs.readFile('packages/dsh-plugin/src/tools.ts', 'utf8');
  const service = await fs.readFile('packages/dsh-plugin/src/service.ts', 'utf8');
  const client = await fs.readFile('packages/dsh-plugin/src/client/index.tsx', 'utf8');
  const added = ['quallens_preflight', 'quallens_design_evidence', 'quallens_skill_preflight',
    'quallens_fault_preflight', 'quallens_task'];
  for (const name of added) {
    assert.ok(tools.includes(`name: '${name}'`), `missing tool ${name}`);
    assert.ok(client.includes(`'${name}'`), `client card missing ${name}`);
    const op = name.replace('quallens_', '');
    assert.ok(zh[`op.${op}`] && en[`op.${op}`], `missing card labels for ${name}`);
  }
  // Cancel is scoped to read-only analysis calls, never arbitrary processes or side effects.
  assert.match(tools, /it never kills arbitrary processes or rolls back side effects/);
  assert.match(service, /private trackableTask\(args: string\[\]\): boolean \{/);
  assert.match(service, /if \(\['scan', 'diagnose', 'preflight', 'govern', 'deep', 'heavy', 'check'\]\.includes\(operation\)\) return true/);
  assert.match(service, /task\.controller\.abort\(Error\('CANCELLED_BY_USER'\)\)/);
  assert.match(service, /path\.resolve\(task\.projectRoot\) !== projectRoot/);
  assert.match(service, /async taskControl\(/);
  // New writes stay outside DSH: no fix/build/init commands are exposed by the new tools.
  for (const name of added) {
    const start = tools.indexOf(`name: '${name}'`);
    const block = tools.slice(start, tools.indexOf('ctx.tools.register', start + 10));
    assert.ok(!/fix apply|build --apply|test run|init --apply|device capture/.test(block), `${name} must stay read-only`);
  }
});

test('DSH M3 normalizers bound preflight, design evidence, skill/fault preflight and task results', () => {
  const preflight = normalizePreflight({ schemaVersion: '1.0', status: 'incomplete', code: 'INCOMPLETE', data: { data: {
    runId: 'preflight-1', taskType: 'preflight', status: 'incomplete', findings: [{ ruleId: 'R1', severity: 'medium',
      file: 'entry/src/main/ets/Index.ets', message: '示例发现' }], missing: ['缺少故障日志'], errors: [], scope: [],
    report: { summary: '发布前体检：待补证据', coverageSummary: { checked: 2, total: 4, missing: 2 }, gaps: [{ text: '缺少设计证据' }],
      stages: [{ id: 'plan', status: 'done' }, { id: 'execute', status: 'done' }, { id: 'verify', status: 'skipped' }],
      timeline: [], verification: { status: 'not-run' } }, data: {} } } }, { root: '/project', maxFindings: 20, product: 'entry' });
  assert.equal(preflight.operation, 'preflight');
  assert.equal(preflight.status, 'incomplete');
  assert.equal(preflight.findings.length, 1);
  assert.ok(preflight.gaps.includes('缺少故障日志') && preflight.gaps.includes('缺少设计证据'));
  assert.equal(preflight.details.boundary, 'not-official-audit');
  assert.equal(preflight.stages.length, 3);
  assert.match(renderResult(preflight), /阶段：plan 完成/);

  const evidence = normalizeDesignEvidence({ schemaVersion: '1.0', status: 'incomplete', code: 'INCOMPLETE', data: { data: {
    runId: 'design-1', summary: '设计审阅不完整', findings: [], missing: ['设备证据与合同不匹配'], data: {
      status: 'incomplete', summary: '设计审阅不完整', findings: [], missing: ['设备证据与合同不匹配'],
      profile: { product: 'entry', pages: [], components: [] },
      audit: { checkedFiles: 2, dimensions: [], groups: [], recommendations: [], coverage: [], verification: { status: 'partial' } },
      theme: {}, artifacts: [] } } } }, { root: '/project', maxFindings: 20, evidence: '.quallens/design-evidence.json' });
  assert.equal(evidence.operation, 'design_evidence');
  assert.equal(evidence.details.evidence, '.quallens/design-evidence.json');
  assert.equal(evidence.details.boundary, 'evidence-merge-does-not-replace-screen-reader-focus-contrast');
  assert.ok(evidence.gaps.includes('设备证据与合同不匹配'));
  assert.ok(evidence.nextActions.some(action => /不升级为已覆盖|不替代读屏/.test(action)));

  const skill = normalizeSkillPreflight({ schemaVersion: '1.0', status: 'incomplete', code: 'SKILL_REVIEW_INCOMPLETE',
    missing: ['缺少 AgentCard'], data: { data: { status: 'incomplete', summary: 'Skill 静态预检：不完整',
      findings: [{ ruleId: 'SKILL-NAME-MISSING', severity: 'medium', file: 'SKILL.md', message: '缺少名称' }],
      missing: ['缺少 AgentCard', '缺少 AgentCard'],
      details: { skillReview: { skills: 1, agentCards: 0, aigcDeclared: false, securityMaterials: 0, conclusion: 'not-reviewed' } },
      scope: ['SKILL.md'], notes: [] } } }, { root: '/project', path: 'skill', maxFindings: 20 });
  assert.equal(skill.operation, 'skill_preflight');
  assert.equal(skill.counts.skills, 1);
  assert.equal(skill.details.conclusion, 'not-reviewed');
  assert.deepEqual(skill.gaps, ['缺少 AgentCard']);
  assert.ok(skill.findings.length === 1 && skill.nextActions.length >= 1);
  assert.match(renderResult(skill), /Skill 静态预检/);

  const rules = normalizeFaultPreflight({ schemaVersion: '1.0', status: 'completed', code: 'OK', data: { data: {
    ruleCatalog: true, version: '1.5.0', sourceHash: 'h', counts: { total: 160 }, total: 160, items: [
      { id: 'JS-UNDEFINED-READ', heading: 'JS-UNDEFINED-READ · 空值属性读取', source: 'kb', classification: 'mechanism' },
      { id: 'ARKUI-TEST', heading: 'ARKUI-TEST', source: 'kb', classification: 'staticRisk' }] } } },
  { root: '/project', query: 'undefined', maxFindings: 20 });
  assert.equal(rules.operation, 'fault_preflight');
  assert.equal(rules.items.length, 1);
  assert.equal(rules.items[0].id, 'JS-UNDEFINED-READ');
  assert.equal(rules.details.conclusion, 'not-diagnosis');
  assert.ok(rules.gaps.some(gap => /未证明全量适用/.test(gap)));
  assert.match(rules.summary, /不构成诊断或根因/);

  const progress = normalizeTask({ action: 'progress', root: '/project', tasks: [{ taskId: 'task-1', operation: 'scan',
    projectRoot: '/project', startedAt: '2026-12-18T00:00:00.000Z', elapsedMs: 1200, status: 'running' }] });
  assert.equal(progress.operation, 'task');
  assert.equal(progress.counts.active, 1);
  assert.equal(progress.items[0].id, 'task-1');
  assert.match(renderResult(progress), /task-1 · scan/);
  const receipt = normalizeTask({ action: 'cancel', root: '/project', tasks: [], taskId: 'task-1', cancelRequested: true });
  assert.equal(receipt.status, 'completed', 'the control request, not the original task, has completed');
  assert.equal(receipt.code, 'CANCEL_REQUESTED');
  assert.equal(receipt.details.taskStatus, 'cancelling');
  const missing = normalizeTask({ action: 'cancel', root: '/project', tasks: [], taskId: 'task-9', reason: 'TASK_NOT_FOUND' });
  assert.equal(missing.status, 'failed');
  assert.equal(missing.code, 'TASK_NOT_FOUND');
  for (const item of [preflight, evidence, skill, rules, progress]) {
    const card = cardMeta(item);
    assert.equal(card.v, 2);
    assert.equal(card.op, item.operation);
    assert.ok(['findings', 'text', 'empty', 'metrics', 'preview', 'tree', 'timeline', 'diff'].includes(card.intent));
  }
  for (const operation of ['preflight', 'design_evidence', 'skill_preflight', 'fault_preflight', 'task'])
    assert.ok(RESULT_OPERATIONS.includes(operation), `result operation missing ${operation}`);
});

const shellOutput = data => ({ stdout: { text: JSON.stringify({ schemaVersion: '1.0', status: 'completed', code: 'OK', data }) },
  stderr: { text: '' } });
async function taskService(t, scan, writes = [], host = {}) {
  // Keep SDK peers at their installed paths so their own package-relative imports still resolve.
  const requireFromPlugin = createRequire(path.resolve('packages/dsh-plugin/package.json'));
  const { build } = createRequire(path.resolve('package.json'))('esbuild');
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-dsh-task-'));
  t.after(() => fs.rm(temp, { recursive: true, force: true }));
  const outfile = path.join(temp, 'service.mjs');
  await build({ entryPoints: ['packages/dsh-plugin/src/service.ts'], outfile, bundle: true, platform: 'node',
    format: 'esm', target: 'node22', plugins: [{ name: 'installed-host-peers', setup(builder) {
      builder.onResolve({ filter: /^@deepseek-ai\// }, args => ({ path: requireFromPlugin.resolve(args.path), external: true }));
    } }] });
  const { default: QuallensService } = await import(pathToFileURL(outfile).href);
  const root = path.resolve('packages/QualLensDebugKit');
  const fsView = {
    lstat: async (file, options) => (await fs.lstat(path.resolve(options?.cwd ?? root, file)).catch(error => {
      if (error.code !== 'ENOENT') throw error;
    }))?.isFile() ? { type: 'file' } : undefined,
    resolve: async (file, options) => ({ displayPath: path.resolve(options?.cwd ?? root, file) }),
    contains: () => true, stat: async () => undefined,
    writeText: async (_target, text) => { writes.push(JSON.parse(text).status); },
  };
  return new QuallensService({ reflect: { provide() {} }, get: key => key === 'fs' ? fsView : host[key],
    shellEnv: { collect: () => ({}) }, shell: {
      resolve: spec => spec, execute: async spec => ({ result: () => {
        if (spec.command.includes('--version')) return shellOutput({ version: MIN_CLI_VERSION, capabilities: host.capabilities });
        if (host.design && spec.command.includes('preview')) return host.design(spec);
        if (spec.command.includes('compare') && host.show) return host.show(spec);
        assert.match(spec.command, /scan/);
        return scan(spec.signal);
      } }),
    } }, { projectRoot: root, cliPath: 'fixture-cli' });
}

test('DSH comparison preserves old CLI tools and fails closed without host permission', async t => {
  const exec = { signal: new AbortController().signal, agent: {}, callId: 'compare' };
  const args = { action: 'run', input: 'fixture.log', model: 'local' };
  const old = await taskService(t, () => shellOutput({}));
  assert.equal((await old.crashCompare(args, exec)).code, 'QUALLENS_COMPARE_UNSUPPORTED');
  assert.equal((await old.scan({ scope: 'project' }, exec)).status, 'completed');
  for (const host of [
    { capabilities: ['crash-compare/v1'] },
    { capabilities: ['crash-compare/v1'], sandboxPolicy: { resolve: () => ({ mode: 'workspace-write' }) },
      approval: { request: () => assert.fail('restricted policy must not show an approval') },
      subprocess: { spawnTerminal: () => assert.fail('restricted policy must not start a PTY') } },
  ]) {
    const current = await taskService(t, () => shellOutput({}), [], host);
    assert.equal((await current.crashCompare(args, exec)).code, 'QUALLENS_COMPARE_HOST');
  }
});

test('DSH comparison relays only allow-once and discards status after cancellation', async t => {
  const id = '2d952806-d5aa-4a9e-b590-8762aa73ae9e', sentinel = 'DSH_TERMINAL_PRIVATE';
  const compact = { schemaVersion: 'quallens.crash-comparison/1', status: 'completed', reportId: id,
    summary: { samples: 1 }, cases: [sentinel] };
  for (const mode of ['deny', 'allow-once', 'cancel']) {
    const output = new PassThrough(), done = Promise.withResolvers(), asked = Promise.withResolvers(), writes = [];
    const host = { capabilities: ['crash-compare/v1'], show: () => shellOutput(compact),
      approval: { request: async ({ signal, toolName }) => {
        assert.equal(toolName, 'quallens_crash_compare');
        asked.resolve();
        if (mode === 'cancel') await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }));
        return mode === 'deny' ? 'allowed-always' : 'allowed-once';
      } },
      subprocess: { spawnTerminal: async ({ argv }) => {
        assert.ok(argv.includes('--dsh-approval') && argv.includes('--save') && argv.includes('--compact'));
        queueMicrotask(() => output.write(`${sentinel}\n请求 ID：${id}\n`));
        return { output, done: done.promise, terminate: async () => { output.end(); done.resolve(); },
          write: async line => {
            writes.push(line);
            if (line.startsWith('approve')) {
              output.end(JSON.stringify({ schemaVersion: '1.0', status: 'completed', code: 'OK', data: compact }) + '\n');
              done.resolve();
            }
          } };
      } } };
    const service = await taskService(t, () => shellOutput({}), [], host);
    const exec = { signal: new AbortController().signal, agent: {}, callId: 'compare' };
    const run = service.crashCompare({ action: 'run', input: 'fixture.log', model: 'local' }, exec);
    await Promise.race([asked.promise, run.then(result => assert.fail(JSON.stringify(result)))]);
    if (mode === 'cancel') {
      const [item] = (await service.taskControl({ action: 'progress' }, exec)).items;
      await service.taskControl({ action: 'cancel', taskId: item.id }, exec);
    }
    const result = await run;
    assert.equal(result.status, mode === 'deny' ? 'requiresApproval' : mode === 'cancel' ? 'cancelled' : 'completed');
    assert.equal(writes.filter(line => line.startsWith('approve')).length, mode === 'allow-once' ? 1 : 0);
    assert.doesNotMatch(JSON.stringify(result), new RegExp(sentinel));
    const read = await service.crashCompare({ action: 'show', reportId: id }, exec);
    assert.equal(read.details.reportId, id);
    assert.doesNotMatch(JSON.stringify(read), new RegExp(sentinel));
    assert.equal((await service.taskControl({ action: 'progress' }, exec)).counts.active, 0);
  }
});

test('DSH v2 wraps the actual PTY argv in the current sandbox and includes exact scope in native approval', async t => {
  const id = '2d952806-d5aa-4a9e-b590-8762aa73ae9e';
  const exec = { signal: new AbortController().signal, agent: {}, callId: 'crash-review' };
  const policy = { mode: 'workspace-write', workspaceRoot: '/fixture' };
  for (const choice of ['allowed-once', 'rejected', 'invalid-scope', 'partial-sandbox', 'policy-changed']) {
    const output = new PassThrough(), done = Promise.withResolvers(), calls = [];
    let changed = false;
    const compact = { schemaVersion: 'quallens.crash-comparison/2', reportId: id, status: 'completed',
      reviewStatus: 'approved', summary: { samples: 1 }, cases: ['DSH_SCOPE_PRIVATE'] };
    const marker = { requestId: choice === 'invalid-scope' ? 'other' : id, origin: 'https://api.deepseek.com',
      model: 'deepseek-chat', configId: 'selected-cloud', samples: 1 };
    const service = await taskService(t, () => shellOutput({}), [], {
      capabilities: ['crash-compare/v2'],
      sandboxPolicy: { resolve: () => changed ? { ...policy, mode: 'read-only' } : policy },
      sandbox: { confine: async (argv, scoped) => {
        assert.deepEqual(scoped, policy);
        assert.ok(argv.includes('--dsh-review'));
        calls.push('confine');
        return { argv: ['fixture-sandbox', ...argv], enforcement: choice === 'partial-sandbox' ? 'partial' : 'full' };
      } },
      approval: { request: async ({ reason, toolName }) => {
        assert.equal(toolName, 'quallens_crash_compare');
        assert.match(reason, /https:\/\/api\.deepseek\.com/);
        assert.match(reason, /deepseek-chat/);
        assert.doesNotMatch(reason, /DSH_SCOPE_PRIVATE/);
        calls.push('ask');
        changed = choice === 'policy-changed';
        return changed ? 'allowed-once' : choice;
      } },
      subprocess: { spawnTerminal: async ({ argv }) => {
        assert.equal(argv[0], 'fixture-sandbox');
        calls.push('spawn');
        queueMicrotask(() => output.write(`QL-CRASH-REVIEW:${Buffer.from(JSON.stringify(marker)).toString('base64url')}\n请求 ID：${id}\n`));
        return { output, done: done.promise, terminate: async () => { output.end(); done.resolve(); }, write: async line => {
          calls.push(line.startsWith('approve') ? 'approve' : 'reject');
          const denied = line.startsWith('reject');
          const data = denied ? { ...compact, status: 'incomplete', reviewStatus: 'rejected', reportId: undefined } : compact;
          output.end(JSON.stringify({ schemaVersion: '1.0', status: denied ? 'requiresApproval' : 'completed',
            code: denied ? 'APPROVAL_REJECTED' : 'OK', data }) + '\n');
          done.resolve();
        } };
      } },
    });
    const result = await service.crashCompare({ action: 'run', input: 'fixture.log', model: 'selected-cloud' }, exec);
    assert.deepEqual(calls, choice === 'partial-sandbox' ? ['confine'] : choice === 'invalid-scope' ? ['confine', 'spawn']
      : choice === 'policy-changed' ? ['confine', 'spawn', 'ask']
      : ['confine', 'spawn', 'ask', choice === 'rejected' ? 'reject' : 'approve']);
    if (choice === 'allowed-once') assert.equal(result.details.reportId, id);
    if (choice === 'rejected') { assert.equal(result.counts.samples, 1); assert.equal(result.details.reportId, undefined); }
    assert.doesNotMatch(JSON.stringify(result), /DSH_SCOPE_PRIVATE|api\.deepseek\.com/);
  }
});

test('DSH v2 rules remain usable under read-only sandbox with no model, write or approval', async t => {
  const policy = { mode: 'read-only', workspaceRoot: '/fixture' };
  const service = await taskService(t, () => shellOutput({}), [], {
    capabilities: ['crash-compare/v2'], sandboxPolicy: { resolve: () => policy },
    show: spec => {
      assert.deepEqual(spec.sandboxPolicy, policy);
      assert.match(spec.command, /--dsh-review/);
      assert.doesNotMatch(spec.command, /--model|--save/);
      return shellOutput({ schemaVersion: 'quallens.crash-comparison/2', status: 'completed',
        reviewStatus: 'not-requested', summary: { samples: 1 } });
    }
  });
  const result = await service.crashCompare({ action: 'run', input: 'fixture.log' },
    { signal: new AbortController().signal });
  assert.equal(result.status, 'completed');
  assert.equal(result.counts.samples, 1);
  assert.equal(result.details.reportId, undefined);
});

test('P1-17 an executor rejection without cancellation stays an error and releases the task', async t => {
  const service = await taskService(t, () => { throw Error('FIXTURE_FAILURE'); });
  const exec = { signal: new AbortController().signal };
  await assert.rejects(service.scan({ scope: 'project' }, exec), /FIXTURE_FAILURE/);
  assert.equal((await service.taskControl({ action: 'progress' }, exec)).counts.active, 0);
});

for (const settlement of ['resolve', 'reject', 'host-abort']) {
  test(`P1-17 ${settlement}: track cancelling until settlement and discard only the cancelled request`, async t => {
    const started = Promise.withResolvers(), late = Promise.withResolvers(), writes = [];
    let scans = 0;
    const service = await taskService(t, signal => {
      if (++scans === 1) { started.resolve(signal); return late.promise; }
      return shellOutput({});
    }, writes);
    const owner = new AbortController(), exec = { signal: new AbortController().signal };
    const pending = service.scan({ scope: 'project' }, { signal: owner.signal }).catch(error => ({ error: String(error) }));
    const signal = await started.promise;
    const progress = () => service.taskControl({ action: 'progress' }, exec);
    const [before] = (await progress()).items;
    assert.equal(before.source, 'running');
    const cancel = () => service.taskControl({ action: 'cancel', taskId: before.id }, exec);
    let receipt;
    if (settlement === 'host-abort') owner.abort();
    else receipt = await cancel();
    const [during] = (await progress()).items;
    const sibling = await service.scan({ scope: 'project' }, exec);
    if (settlement === 'resolve') late.resolve(shellOutput({ report: { summary: 'LATE_RESULT' } }));
    else late.reject(Error('LATE_REJECTION'));
    const terminal = await pending;
    assert.deepEqual({ aborted: signal.aborted, active: during.source, same: during.id === before.id,
      sibling: sibling.status, terminal: terminal.status ?? terminal.error, code: terminal.code,
      count: (await progress()).counts.active, staleCancel: (await cancel()).code, writes },
    { aborted: true, active: 'cancelling', same: true, sibling: 'completed', terminal: 'cancelled',
      code: 'TASK_CANCELLED', count: 0, staleCancel: 'TASK_NOT_FOUND', writes: ['completed'] });
    assert.doesNotMatch(JSON.stringify(terminal), /LATE_RESULT|LATE_REJECTION/);
    assert.equal(terminal.details.taskId, before.id);
    if (receipt) assert.deepEqual([receipt.status, receipt.code, receipt.details.taskStatus],
      ['completed', 'CANCEL_REQUESTED', 'cancelling']);
  });
}

test('P1-17 cancelled projections do not manufacture file coverage or design results', () => {
  const envelope = { schemaVersion: '1.0', status: 'cancelled', code: 'TASK_CANCELLED', data: { taskId: 'task-9' } };
  const options = { root: '/project', scope: 'file', maxFindings: 1 };
  for (const result of [normalizeScan(envelope, options), normalizeGovern(envelope, options), normalizeDeep(envelope, options),
    normalizePreflight(envelope, options), normalizeDiagnose(envelope, options), normalizeCheck(envelope, options),
    normalizeDesignReview(envelope, options), normalizeDesignEvidence(envelope, options), normalizeHeavy(envelope, options),
    normalizeUiDesign(envelope, { ...options, action: 'brief' }), normalizeUiDesign(envelope, { ...options, action: 'generate' })]) {
    assert.deepEqual([result.status, result.code, result.details.taskId, result.coverage, result.artifacts],
      ['cancelled', 'TASK_CANCELLED', 'task-9', [], []], result.operation);
  }
});
