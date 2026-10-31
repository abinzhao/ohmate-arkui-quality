import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { contentHash, stableHash } from '../packages/contracts/src/index.js';
import { PATTERNS, matchPatterns, type CrashFacts } from '../packages/core/src/crash-patterns.js';

const root = path.resolve(import.meta.dirname, '..');
const references = process.env.OHMATE_REFERENCE_ROOT ?? path.resolve(root, '../.trae/skills');
const output = path.join(root, 'docs/acceptance/IDE-019-029');
const locations = {
  'fault-mode-library.md': 'hmos-jscrash-analysis/references/fault-mode-library.md',
  'fault_mode.md': 'hmos-cppcrash-analysis/references/fault_mode.md',
  'gwp_asan.md': 'hmos-cppcrash-analysis/references/gwp_asan.md',
  'jsruntime.md': 'hmos-cppcrash-analysis/references/jsruntime.md'
};
const sources = new Map<string, string>();
for (const [name, relative] of Object.entries(locations)) sources.set(name, await fs.readFile(path.join(references, relative), 'utf8'));
const reviews = [];
assert.equal(new Set(PATTERNS.map(p => p.id)).size, PATTERNS.length);
assert.equal(new Set(PATTERNS.map(p => p.mechanism)).size, PATTERNS.length);
for (const pattern of PATTERNS) {
  const name = Object.keys(locations).find(name => pattern.source.name.endsWith(name));
  assert.ok(name, pattern.id);
  const source = sources.get(name)!;
  assert.equal(contentHash(source), pattern.source.contentHash, `${pattern.id}: 来源快照已变化`);
  let excerpt: string | undefined;
  if (pattern.family === 'js') {
    excerpt = source.split('\n').find(line => line.startsWith('|') && line.includes(`\`${pattern.trigger.errorName}\``) &&
      new RegExp(pattern.trigger.message!, 'i').test(line.split('|')[3]?.replaceAll('`', '').trim() ?? ''));
  } else if (pattern.classification === 'signal') {
    excerpt = source.split('\n').find(line => line.includes(`| ${pattern.trigger.signalCode} |`));
  } else if (pattern.trigger.detector) {
    excerpt = source.split('\n').find(line => line.startsWith('|') &&
      line.includes(`\`${pattern.positive.detectorMessage?.split(' at ')[0]}\``));
  } else {
    excerpt = source.split('\n').find(line => line.startsWith('LastFatalMessage:') &&
      new RegExp(pattern.trigger.fatalMessage!, 'i').test(line));
  }
  assert.ok(excerpt, `${pattern.id}: 来源没有对应错误信号`);
  assert.ok(matchPatterns(pattern.positive).some(c => c.pattern.id === pattern.id), pattern.id);
  assert.ok(!matchPatterns(pattern.negative).some(c => c.pattern.id === pattern.id), pattern.id);
  for (const key of pattern.required) {
    const missing = { ...pattern.positive, [key]: key === 'frames' ? [] : undefined } as CrashFacts;
    assert.ok(!matchPatterns(missing).some(c => c.pattern.id === pattern.id), `${pattern.id}: 缺少${key}仍匹配`);
  }
  reviews.push({ id: pattern.id, mechanism: pattern.mechanism, classification: pattern.classification,
    source: pattern.source, excerpt: excerpt.trim(), counted: pattern.classification === 'mechanism',
    checks: ['source-hash-and-signal', 'positive', 'exclusion', 'each-required-field-missing'],
    causeBoundary: pattern.family === 'js' ? '运行时消息对应的失败机制；原始业务责任仍需应用调用和源码' :
      pattern.classification === 'signal' ? '仅操作系统信号分类，不计入根因机制数量' :
      pattern.trigger.detector ? '检测器确认的内存机制；访问/申请/释放责任需要符号复核' :
        '精确运行时保护错误与调用帧；责任模块仍需复核调用链' });
}
const mechanisms = PATTERNS.filter(p => p.classification === 'mechanism');
assert.ok(mechanisms.length >= 50);
await fs.writeFile(path.join(output, 'knowledge-index.json'), JSON.stringify(PATTERNS, null, 2));
const result = { status: 'passed', knowledgeHash: stableHash(PATTERNS), entries: PATTERNS.length,
  effectiveMechanisms: mechanisms.length, jsMechanisms: mechanisms.filter(p => p.family === 'js').length,
  nativeMechanisms: mechanisms.filter(p => p.family === 'native').length, signalClassifications: PATTERNS.length - mechanisms.length,
  cases: ['sources-versioned-and-content-matched', 'independent-mechanisms-exclude-signal-taxonomy',
    'positive-exclusion-and-each-required-evidence', 'import-reexport-one-export-contract-mechanism'],
  reviews, limitations: ['文档依据及开发用例复核，不是第三方独立评测或领域专家签字',
    '运行时错误机制不等于原始业务责任，模型质量与官方Top1指标另行验证'] };
await fs.writeFile(path.join(output, 'knowledge-review.json'), JSON.stringify(result, null, 2));
console.log(`知识复核：${result.effectiveMechanisms}条根因机制（JS ${result.jsMechanisms}、Native ${result.nativeMechanisms}），另${result.signalClassifications}条信号分类；来源与必要证据全部通过`);
