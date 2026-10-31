import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { contentHash, stableHash } from '../packages/contracts/src/index.js';
import { excludedEvaluationSources } from './evaluation-artifacts.mjs';

const output = path.resolve(process.argv[2] ?? 'docs/acceptance/IDE-expansion-20261031-independent');
await fs.access(path.dirname(output));
await fs.mkdir(output, { recursive: true });
const exec = promisify(execFile), revision = '91c70759363c46557b694792bf34a2551a7af5ba';
const excluded = await excludedEvaluationSources(process.cwd()), sources = [];
const files = [
  'LICENSE',
  'test/built-ins/JSON/parse/invalid-whitespace.js',
  'test/built-ins/Number/prototype/toFixed/range.js',
  'test/built-ins/DataView/prototype/getInt32/index-is-out-of-range.js',
  'test/built-ins/DataView/prototype/getInt32/negative-byteoffset-throws.js'
];
for (const file of files) {
  const { stdout } = await exec('gh', ['api', `repos/tc39/test262/contents/${file}?ref=${revision}`],
    { maxBuffer: 1024 * 1024 });
  const data = JSON.parse(stdout), bytes = Buffer.from(data.content, 'base64');
  const hash = contentHash(bytes.toString('utf8'));
  const name = file.replaceAll('/', '__');
  await fs.writeFile(path.join(output, name), bytes, { flag: 'wx' });
  sources.push({ sourceId: `tc39/test262@${revision}/${file}`, url: data.html_url, revision, file: name,
    sha256: hash, license: 'BSD-3-Clause; each source copyright notice retained',
    knownSourceOverlap: excluded.hashes.has(hash),
    upstreamTruth: file === 'LICENSE' ? 'license' : 'Normative test asserts an exception or valid boundary before OHMate execution',
    acceptanceStatus: 'candidate-only; original test is not a HarmonyOS faultlog or independent diagnosis label',
    reviewer: '', reviewedAt: null, rawHarmonyOsFault: null });
}
const report = { schemaVersion: '1.0', status: 'awaiting-independent-review', fetchedAt: new Date().toISOString(),
  sources, sourceExclusionsHash: excluded.hash,
  requiredReviewer: { role: 'Independent HarmonyOS/ArkUI reviewer, uninvolved in rule/model implementation or tuning',
    name: '', affiliation: '', independenceDeclaration: '', signature: '', reviewedAt: null },
  performanceSources: [
    { url: 'https://gitee.com/openharmony/arkui_ace_engine/issues/ICW5HS', title: 'segmentButton性能优化',
      status: 'issue retrieved; no reproducible payload/trace and no pre-truth, excluded from scored cases' },
    { url: 'https://gitee.com/openharmony/arkui_ace_engine/issues/ICVLNG', title: 'benchmark性能劣化检测脚本',
      status: 'issue retrieved; no scored defect example, excluded from denominator' }
  ],
  protocol: ['No candidate is executed against OHMate or used for tuning in this stage',
    'Reviewer must verify permission, near duplicates and source independence beyond byte hashes',
    'Run source on pinned HarmonyOS 6+ runtime; preserve raw log/trace, OS/API/build/input hashes',
    'Reviewer freezes mechanism/diagnosis and negative controls before seeing OHMate output',
    'Unknown/refused/timed-out scored cases remain in frozen denominator; no resampling after output',
    'Remote TRAE weights cannot be identity-pinned by CLI model name; current independent crash executor requires a local pinned identity'],
  independentAcceptance: false };
await fs.writeFile(path.join(output, 'source-register.json'), JSON.stringify({ ...report, registerHash: stableHash(report) }, null, 2), { flag: 'wx' });
await fs.writeFile(path.join(output, 'reviewer-signoff.md'),
  '# 独立双80%事前复核表\n\n' +
  '状态：待真实独立复核。此表与来源登记不是验收通过证明。\n\n' +
  '## 独立复核人\n\n姓名、单位、职责：待填写。与规则/知识/模型开发和调参的关系：待声明。签署、时间：待填写。\n\n' +
  '## 事前真值\n\n每例必须记录来源URL/固定revision/许可/原字节hash、设备OS/API/产物hash、原始故障证据、机制与排除条件、预期Finding范围或根因ID。复核人先核对真值，再冻结，最后打开分析输出。\n\n' +
  'Test262候选提供语言边界的上游断言；需由复核人验证在目标鸿蒙运行时的真实故障和诊断标签。Gitee性能条目缺少输入及Trace，当前不计入分母。不能依据issue标题编写性能真值。\n\n' +
  '## 冻结与执行\n\n使用 `pnpm evaluate:prepare <draft.json> <manifest.json>` 冻结规则、完整知识包、发行物、parser及事前真值。当前独立Crash执行器要求有稳定权重与运行身份的本地模型；TRAE CLI实际可用性另测。冻结后变更模型/规则/知识须建立新版本。\n\n' +
  '验收发现率=命中Finding/全部冻结真值Finding；Top1=正确且引用合法的模型回答/全部冻结Crash。另报误报、拒答、超时、不支持。两项都达到80%且人员、来源、真值有效才能通过。\n', { flag: 'wx' });
console.log(`独立候选 ${sources.length - 1} 份、许可快照1份；复核人与鸿蒙原始证据仍待签署：${output}`);
