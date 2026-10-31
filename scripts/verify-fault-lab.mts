import fs from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
import { contentHash, stableHash, type TextSnapshot } from '../packages/contracts/src/index.js';
import { scan, RULE_VERSION } from '../packages/core/src/scan.js';
import { crash } from '../packages/core/src/crash.js';
import { traeTextModel } from '../packages/core-bridge/src/agent-providers.js';
import { crashModelSchema } from '../packages/core/src/crash.js';

const root = process.cwd(), mode = process.argv[2], output = path.resolve(process.argv[3] ?? 'build/fault-lab-evaluation');
const file = 'entry/src/main/ets/components/DevelopmentTruth.ets';
const ui = (body: string, fields = '') => `@ComponentV2\nstruct DevelopmentTruth {\n${fields}\nbuild() {\n${body}\n}\n}`;
const scans = [
  ['eager', ui("List() { ForEach(this.items, (item: string) => { ListItem() { Text(item) } }, (item: string) => item) }",
    '@Local items: string[] = [];'), 'ARKUI-EAGER-DYNAMIC-LIST', 'ForEach'],
  ['key-json', ui("ForEach(this.items, (item: string) => { Text(item) }, (item: string) => JSON.stringify(item))",
    '@Local items: string[] = [];'), 'ARKUI-KEY-SERIALIZATION', 'JSON.stringify(item)'],
  ['render-json', ui('Text(JSON.stringify(this.items))', '@Local items: string[] = [];'),
    'ARKUI-RENDER-SERIALIZATION', 'JSON.stringify(this.items)'],
  ['sync-file', "import { fileIo } from '@kit.CoreFileKit';\n" + ui("Text(fileIo.readTextSync('sample'))"),
    'ARKUI-RENDER-SYNC-IO', "fileIo.readTextSync('sample')"],
  ['fanout', ui('Column() { Text(String(this.count))\nText(String(this.count))\nText(String(this.count)) }',
    '@Local count: number = 0;'), 'ARKUI-STATE-FANOUT', 'count:'],
  ['render-write', ui('this.count += 1;\nText(String(this.count))', '@Local count: number = 0;'),
    'ARKUI-STATE-RENDER-WRITE', 'this.count += 1'],
  ['nesting', ui("Column() { Row() { Column() { Row() { Column() { Row() { Text('deep') } } } } } }"),
    'ARKUI-NESTING-DEPTH', "Row() { Text('deep')"],
  ['duplicate', ui("Text('same').width(100).width(100)"), 'ARKUI-DUPLICATE-ATTRIBUTE', '.width(100)'],
  ['constant-key', ui("ForEach(this.items, (item: string) => { Text(item) }, () => 'same')",
    '@Local items: string[] = [];'), 'ARKUI-ITERATION-CONSTANT-KEY', "'same'"],
  ['index-key', ui("ForEach(this.items, (item: string) => { Text(item) }, (item: string, index: number) => index.toString())",
    '@Local items: string[] = [];'), 'ARKUI-ITERATION-INDEX-KEY', 'index.toString()'],
  ['control-resource', ui("Text('control').fontColor($r('sys.color.font_secondary'))"), '', ''],
  ['control-event', ui("Text('control').onClick(() => { this.count++; JSON.stringify(this.items); })",
    '@Local count: number = 0;\n@Local items: string[] = [];'), '', ''],
  ['control-small', ui("List() { ForEach(['a','b'], (item: string) => { ListItem() { Text(item) } }, (item: string) => item) }"), '', '']
].map(([id, text, ruleId, token]) => {
  const start = ruleId === 'ARKUI-DUPLICATE-ATTRIBUTE' ? text.lastIndexOf(token) : text.indexOf(token);
  return { id, text, expected: ruleId ? [{ ruleId, file, start, end: start + token.length }] : [] };
});
// Explicitly authored BEFORE model execution; these synthetic logs remain development data.
const crashCases = [
  ['json', 'SyntaxError', 'Unexpected token in JSON', 'JS-JSON'],
  ['uri', 'URIError', 'DecodeURI: invalid character: %GG', 'JS-URI'],
  ['array', 'RangeError', 'Invalid array length', 'JS-ARRAY-LENGTH'],
  ['time', 'RangeError', 'Invalid time value', 'JS-TIME'],
  ['fraction', 'RangeError', 'fraction must be 0 to 100', 'JS-FRACTION'],
  ['view', 'RangeError', 'getIndex +elementSize > viewSize', 'JS-VIEW-SIZE'],
  ['missing', 'TypeError', 'Cannot read property title of undefined', 'JS-UNDEFINED-READ'],
  ['circular', 'TypeError', 'stack contains value, usually caused by circular structure', 'JS-CIRCULAR-JSON'],
  ['regex', 'SyntaxError', 'nothing to repeat', 'JS-REGEX-REPEAT'],
  ['module', 'ReferenceError', "Cannot find module 'missing' imported from 'entry'.", 'JS-MODULE']
].map(([id, errorName, message, expectedPattern]) => ({ id, expectedPattern,
  text: `Timestamp: 2026-10-31T12:00:00Z\nsessionId: development-${id}\nReason: ${errorName}\nError name: ${errorName}\nError message: ${message}\nStacktrace:\n  at triggerLabCrash (entry/src/main/ets/utils/FaultCases.ets:10:3)\n` }));
await fs.mkdir(output, { recursive: true });
const truthFile = path.join(output, 'truth.json');
if (mode === 'prepare') {
  const truth = { partition: 'development', frozenAt: new Date().toISOString(), rules: RULE_VERSION,
    model: 'gpt-5.4', scans, crashes: crashCases,
    limitations: ['Internal synthetic samples, no independent reviewer; never an independent 80% acceptance',
      'Remote CLI model name/version is not a pinned weight identity', 'Runtime device faults are verified separately'] };
  await fs.writeFile(truthFile, JSON.stringify({ ...truth, truthHash: stableHash(truth) }, null, 2), { flag: 'wx' });
  console.log(`事前开发真值已冻结：${truthFile}`);
} else if (mode === 'run') {
  const raw = await fs.readFile(truthFile, 'utf8'), frozen = JSON.parse(raw);
  const { truthHash, ...truth } = frozen;
  assert.equal(stableHash(truth), truthHash); assert.equal(truth.rules, RULE_VERSION);
  const observations = [], misses = [];
  let hit = 0, expectedCount = 0, falsePositive = 0, crashCorrect = 0, answered = 0;
  for (const c of truth.scans) {
    const snapshot: TextSnapshot = { file, text: c.text, revision: 'development-frozen', contentHash: contentHash(c.text) };
    const run = await scan({ projectRoot: root, files: [snapshot], targetApi: 26, qualityOptions: { maxStateConsumers: 2 } });
    const used = new Set<string>();
    for (const e of c.expected) {
      expectedCount++;
      const finding = run.findings.find(f => !used.has(f.id) && f.ruleId === e.ruleId &&
        f.file === e.file && f.range.start < e.end && e.start < f.range.end);
      if (finding) { used.add(finding.id); hit++; } else misses.push(c.id);
    }
    falsePositive += run.findings.filter(f => !used.has(f.id)).length;
    await fs.writeFile(path.join(output, `scan-${c.id}.json`), JSON.stringify(run, null, 2));
    observations.push({ id: c.id, type: 'scan', rules: run.findings.map(f => f.ruleId), status: run.status });
  }
  const transport = traeTextModel({ enabled: true, model: truth.model }, crashModelSchema);
  for (const c of truth.crashes) {
    const run = await crash({ projectRoot: root, text: c.text, modelTransport: {
      ...transport, identity: { endpoint: 'trae-cli', model: truth.model, provider: 'trae-cli' }
    } });
    if (run.data.ai.status === 'completed') {
      answered++;
      if (run.data.ai.output?.patternId === c.expectedPattern) crashCorrect++;
    }
    await fs.writeFile(path.join(output, `crash-${c.id}.json`), JSON.stringify(run, null, 2));
    observations.push({ id: c.id, type: 'crash', aiStatus: run.data.ai.status, answer: run.data.ai.output?.patternId });
    console.log(`${c.id}: ${run.data.ai.status} ${run.data.ai.output?.patternId ?? ''}`);
  }
  assert.equal(await fs.readFile(truthFile, 'utf8'), raw, '事前真值不得由输出反写');
  const result = { partition: 'development', truthHash, hit, expectedCount, discoveryRate: hit / expectedCount,
    falsePositive, precision: hit / (hit + falsePositive), misses, crashCorrect, crashCount: truth.crashes.length,
    crashTop1: crashCorrect / truth.crashes.length, answered, observations,
    independentAcceptance: 'pending real independent sources, reviewer and pre-truth signoff',
    limitations: truth.limitations };
  await fs.writeFile(path.join(output, 'result.json'), JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result, null, 2));
  if (result.discoveryRate < 0.8 || result.crashTop1 < 0.8) process.exitCode = 1;
} else throw Error('Usage: verify-fault-lab prepare|run [new-output-directory]');
