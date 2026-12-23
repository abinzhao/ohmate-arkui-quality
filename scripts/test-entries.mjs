// Shared entry list so the runner and acceptance refresh agree on what "full run" means.
export const sdkEntries = new Set(['appgallery.mjs', 'design.mjs', 'docs.mjs', 'repair.mjs', 'rules.mjs', 'api20.mjs',
  'governance.mjs', 'quickfix.mjs', 'cli.mjs', 'p1-quality.mjs', 'p2-scan.mjs', 'p2-fix.mjs', 'p2-timeline.mjs',
  'api26.mjs', 'design-material.mjs', 'preflight.mjs', 'pc.mjs', 'startup.mjs', 'offline-privacy.mjs', 'cplusplus.mjs']);
export const entries = [
  'appgallery.mjs',
  'design.mjs',
  'ui-design.mjs',
  'agent-runtime.mjs',
  'providers.mjs',
  'model-stream.mjs',
  'bridge.mjs',
  'protocol-2.0.mjs',
  'assets.mjs',
  'module-scope.mjs',
  'regression.mjs',
  'docs.mjs',
  'contracts.mjs',
  'repair.mjs',
  'rules.mjs',
  'knowledge.mjs',
  'knowledge-issues.mjs',
  'knowledge-search.mjs',
  'api20.mjs',
  'diagnosis.mjs',
  'crash-comparison.mjs',
  'deep.mjs',
  'governance.mjs',
  'evidence.mjs',
  'config.mjs',
  'settings-catalog-concurrency.mjs',
  'memory.mjs',
  'evolution.mjs',
  'boundaries.mjs',
  'repository.mjs',
  'quickfix.mjs',
  'panel.mjs',
  'configuration.mjs',
  'mock-rules.mjs',
  'structured.mjs',
  'skills.mjs',
  'ai-eval.mjs',
  'cli.mjs',
  'dsh-plugin.mjs',
  'test-run.mjs',
  'acceptance-status.mjs',
  'p1-quality.mjs',
  'p2-scan.mjs',
  'p2-fix.mjs',
  'p2-eval.mjs',
  'p2-timeline.mjs',
  'baseline.mjs',
  'trend.mjs',
  'api26.mjs',
  'design-material.mjs',
  'appanalyzer.mjs',
  'release-crash.mjs',
  'gates.mjs',
  'preflight.mjs',
  'pc.mjs',
  'startup.mjs',
  'skill-review.mjs',
  'report-compare.mjs',
  'knowledge-community.mjs',
  'offline-privacy.mjs',
  'cplusplus.mjs',
];

// 用共同入口清单逐项对账，避免重复、遗漏或错跳因总数相同而通过。
export function readSuiteResult(text, lane) {
  const seen = new Map();
  const skippedSubtests = [];
  let suite;
  for (const line of text.split(/\r?\n/)) {
    const heading = /^>>> (\S+)$/.exec(line);
    if (heading) suite = heading[1];
    const row = /^(PASS|SKIP|FAIL) {2}(\S+) {2}(\d+)ms(?: {2}.*)?$/.exec(line);
    if (row) {
      const [, status, name] = row;
      const expected = lane === 'portable' && sdkEntries.has(name) ? 'SKIP' : 'PASS';
      if (seen.has(name) || status !== expected) throw Error('CI_SUITE_RESULT: ' + name);
      seen.set(name, status);
    }
    const conditional = /^ok \d+ - (.+?) # SKIP(?: (.*))?$/.exec(line);
    if (conditional && suite) skippedSubtests.push({suite, name: conditional[1], reason: conditional[2] ?? null});
  }
  if (seen.size !== entries.length || entries.some(name => !seen.has(name))) throw Error('CI_SUITE_RESULT: 入口不齐');
  const skippedSuiteNames = entries.filter(name => seen.get(name) === 'SKIP');
  return {entries: entries.length, passed: entries.length - skippedSuiteNames.length, failed: 0,
    skippedSuites: skippedSuiteNames.length, skippedSuiteNames, skippedSubtests};
}
