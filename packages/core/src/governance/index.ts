import fs from 'node:fs/promises';
import path from 'node:path';
import JSON5 from 'json5';
import { randomUUID } from 'node:crypto';
import { CORE_VERSION, SCHEMA_VERSION, stableHash, contentHash, type QualityRun } from '@quallens/contracts';
import { GovernanceAnalysis, governanceTitles, record, string, type GovernanceAnalysisInput, type GovernanceOperation } from './model.js';
import { analyzeImpact, analyzeTests } from './impact-tests.js';
import { analyzeDependencies } from './dependencies.js';
import { analyzePrivacy } from './privacy.js';
import { analyzeAccessibility } from './accessibility.js';
import { analyzeLifecycle, analyzePower } from './lifecycle-power.js';
import { analyzeSize } from './size.js';
import { readQualityProject } from '../quality-project.js';
import { QualityReader, qualityLimits, relativePath } from '../quality-inputs.js';
import { AnalysisInputs } from '../deep/input.js';
import { projectContext } from '../context.js';
import { redact } from '../crash.js';
export { governanceOperations, governanceTitles } from './model.js';
export type { GovernanceAnalysisInput, GovernanceResult, GovernanceOperation } from './model.js';

export async function analyzeGovernance(input: GovernanceAnalysisInput) {
  const analysis = new GovernanceAnalysis(input);
  if (input.operation !== 'size') await analysis.parse();
  switch (input.operation) {
    case 'impact': analyzeImpact(analysis); break;
    case 'tests': analyzeTests(analysis); break;
    case 'privacy': analyzePrivacy(analysis); break;
    case 'size': analyzeSize(analysis); break;
    case 'dependencies': await analyzeDependencies(analysis); break;
    case 'accessibility': analyzeAccessibility(analysis); break;
    case 'lifecycle': analyzeLifecycle(analysis); break;
    case 'power': analyzePower(analysis); break;
  }
  return analysis.finish();
}
export interface GovernInput {
  projectRoot: string; operation: GovernanceOperation; changedFiles?: string[]; requiredLocales?: string[];
  report?: string; baseline?: string; archive?: string; baselineArchive?: string; product?: string; signal?: AbortSignal;
}
export async function govern(input: GovernInput): Promise<QualityRun> {
  const startedAt = new Date().toISOString(), root = await fs.realpath(input.projectRoot), limits = qualityLimits({ requiredLocales: input.requiredLocales ?? [] });
  const { reader, modules } = await readQualityProject(root, limits, [], input.signal);
  for (const module of modules) {
    await reader.walk(`${module}/src`, 'sources');
    if (input.operation === 'lifecycle') await reader.walk(`${module}/src`, 'native');
    await reader.read(`${module}/Index.ets`);
  }
  for (const snapshot of [...reader.files].filter(f => f.file.endsWith('oh-package.json5'))) {
    try {
      const parameterFile = JSON5.parse(snapshot.text).parameterFile;
      if (typeof parameterFile === 'string') await reader.read(relativePath(path.posix.normalize(path.posix.join(path.posix.dirname(snapshot.file), parameterFile))), true);
    } catch { reader.missingInput(snapshot.file, '参数版本文件无法读取', 'Parameter file unavailable'); }
  }
  const context = await projectContext(root, Object.fromEntries(reader.files.map(f => [f.file, f.text])));
  const product = input.product ? context.products.find(p => p.name === input.product) : context.products.length === 1 ? context.products[0] : undefined;
  const files = new AnalysisInputs(root, input.signal);
  const report = input.report ? JSON.parse(await files.text(input.report)) : undefined;
  const baseline = input.baseline ? JSON.parse(await files.text(input.baseline)) : undefined;
  for (const value of [report, baseline]) {
    const key = input.operation === 'power' ? 'trace' : ['tests', 'size', 'lifecycle'].includes(input.operation) ? 'native' : undefined;
    if (!key || !value?.[key]) continue;
    const source = record(value[key]);
    if (source.text !== undefined) throw Error('GOVERNANCE_NATIVE_FILE_REQUIRED');
    const text = await files.text(relativePath(string(source.file)));
    if (contentHash(text) !== source.contentHash) throw Error('GOVERNANCE_NATIVE_IDENTITY');
    value[key] = { ...source, text };
  }
  const archive = input.archive ? await files.read(input.archive, 128 * 1024 * 1024) : undefined;
  const baselineArchive = input.baselineArchive ? await files.read(input.baselineArchive, 128 * 1024 * 1024) : undefined;
  let permissionDefinitions: unknown, permissionHash: string | undefined;
  if (input.operation === 'privacy') {
    const studio = process.env.DEVECO_HOME || (process.platform === 'darwin' ? '/Applications/DevEco-Studio.app/Contents' : '');
    const sdk = process.env.DEVECO_SDK_HOME ? path.join(process.env.DEVECO_SDK_HOME, 'default') : path.join(studio, 'sdk/default');
    const source = path.join(sdk, 'openharmony/toolchains/lib/PermissionDefinitions.json');
    try {
      const stat = await fs.lstat(source);
      if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 4 * 1024 * 1024) throw Error('SDK_PERMISSION_SIZE');
      const text = await fs.readFile(source, 'utf8'); permissionDefinitions = JSON.parse(text); permissionHash = contentHash(text);
    } catch { /* The analyzer reports the missing SDK, never falls back to an invented permission registry. */ }
  }
  const result = await analyzeGovernance({ ...input, files: reader.files, report, baseline, archive, baselineArchive,
    permissionDefinitions, targetApi: product?.targetApi, compatibleApi: product?.compatibleApi });
  result.missing.push(...reader.missing, ...context.missing, ...context.errors);
  const verification = new QualityReader(root, limits, [], input.signal);
  await verification.init();
  for (const identity of reader.identities) {
    await verification.read(identity.file, true, identity.kind === 'archive');
    if (verification.identities.find(i => i.file === identity.file)?.contentHash !== identity.contentHash) result.missing.push(`${identity.file}：分析期间输入发生变化`);
  }
  await files.verify();
  result.missing = [...new Set(result.missing)];
  result.status = result.missing.length ? 'incomplete' : result.status;
  result.summary = `${governanceTitles[input.operation]}：${result.findings.length} 项发现，${result.missing.length} 项待核验`;
  const inputs = [...reader.identities.map(f => ({ path: f.file, contentHash: f.contentHash, bytes: f.bytes })), ...files.identities]
    .sort((a, b) => a.path.localeCompare(b.path));
  const inputHash = stableHash({ operation: input.operation, inputs, changed: input.changedFiles, locales: input.requiredLocales,
    product: product?.name, targetApi: product?.targetApi, compatibleApi: product?.compatibleApi, sdk: result.details.sdk,
    permissionHash, parserVersion: result.parserVersion, analyzer: 'governance/2' });
  const cell = (value: unknown) => redact(String(value ?? '—')).replace(/\|/g, '\\|').replace(/[\r\n]+/g, ' ').replace(/[<>]/g, c => c === '<' ? '&lt;' : '&gt;');
  const markdown = `# ${governanceTitles[input.operation]}\n\n${result.summary}\n\n` +
    result.findings.map(f => `- ${cell(f.message)}（${cell(f.file)}）\n  ${cell(f.suggestion)}`).join('\n') + '\n\n' +
    result.sections.map(s => `## ${s.title}\n\n| ${s.columns.map(cell).join(' | ')} |\n| ${s.columns.map(() => '---').join(' | ')} |\n` +
      s.rows.map(r => `| ${r.map(cell).join(' | ')} |`).join('\n')).join('\n\n') +
    '\n\n## 待核验与边界\n\n' + [...result.missing, ...result.notes].map(m => `- ${cell(m)}`).join('\n');
  return { schemaVersion: SCHEMA_VERSION, runId: randomUUID(), taskType: 'governance', producer: `core@${CORE_VERSION}`,
    projectId: contentHash(root), scope: inputs.map(f => f.path), inputHash, startedAt, finishedAt: new Date().toISOString(),
    environment: { coreVersion: CORE_VERSION, analyzerVersion: 'governance/2', parserVersion: result.parserVersion, permissionHash,
      product: product?.name, targetApi: product?.targetApi, compatibleApi: product?.compatibleApi, sdk: result.details.sdk },
    status: result.status, findings: result.findings, missing: result.missing, errors: [],
    evidence: inputs.map((f, i) => ({ id: `governance-${i}`, source: f.path, sourceVersion: 'local-input', inputHash,
      contentHash: f.contentHash, createdAt: startedAt, environment: { bytes: f.bytes }, result: '已读取并复核输入身份', missing: [] })),
    data: { kind: input.operation, title: governanceTitles[input.operation], ...result, inputs, markdown } };
}
