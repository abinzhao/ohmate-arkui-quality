import fs from 'node:fs/promises';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { resolveQualityScope, executeTask, projectContext, redact } from '../../core/src/index.ts';
import { contentHash, stableHash } from '../../contracts/src/index.ts';
import { productIdentity } from '../../../scripts/acceptance-status.mjs';

/** Read-only evaluation observations: never inject expectations or model-generated truth into a scan. */
export async function observeProject(rootInput, output, id, productSource) {
  const root = await fs.realpath(rootInput), gaps = [], files = [];
  const context = await projectContext(root);
  const product = context.products.length === 1 ? context.products[0] : undefined;
  const scope = await resolveQualityScope(root, { product: product?.name, mode: 'product' });
  async function collect(relative) {
    const target = path.join(root, relative), stat = await fs.lstat(target);
    if (stat.isSymbolicLink()) { gaps.push(`${relative}: symlink excluded`); return; }
    if (stat.isDirectory()) {
      for (const entry of (await fs.readdir(target)).sort()) await collect(`${relative}/${entry}`);
    } else if (stat.isFile() && /\.(ets|ts)$/.test(relative) && !/\.d\.(ets|ts)$/.test(relative)) {
      if (stat.size > 512 * 1024 || files.length >= 5000) { gaps.push(`${relative}: source limit`); return; }
      const bytes = await fs.readFile(target), text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      files.push({ file: relative, text, revision: 'real-project-observation', contentHash: contentHash(text) });
    }
  }
  for (const source of scope.sourceRoots) await collect(source);
  const config = [];
  for (const name of ['build-profile.json5', 'oh-package.json5', 'oh-package-lock.json5', 'hvigorfile.ts', 'AppScope/app.json5',
    ...scope.selectedModules.flatMap(m => [`${m.path}/oh-package.json5`, `${m.path}/oh-package-lock.json5`, `${m.path}/src/main/module.json5`])]) {
    try { const stat = await fs.lstat(path.join(root, name)); if (stat.isFile() && !stat.isSymbolicLink())
      config.push({ file: name, sha256: contentHash(await fs.readFile(path.join(root, name))) }); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  const nativeInputs = [...new Map((scope.nativeDeclarations ?? []).flatMap(dependency =>
    [[dependency.manifest, dependency.manifestHash], [dependency.declaration, dependency.declarationHash]])).entries()]
    .map(([file, sha256]) => ({ file, sha256 }));
  if (files.reduce((n, f) => n + Buffer.byteLength(f.text), 0) > 32 * 1024 * 1024) throw Error('REAL_PROJECT_SIZE');
  let commit = null;
  try { commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); } catch { /* content identity remains mandatory */ }
  const manifest = { schemaVersion: 'quallens.real-project-input/1', projectId: id, origin: 'user-supplied-real-project',
    publication: 'user-declared-published; not independently authenticated', acquiredAt: new Date().toISOString(),
    gitCommit: commit, evaluatedVersion: 'current-working-tree', productSource, product: product ?? null,
    modules: scope.selectedModules.map(m => ({ path: m.path, type: m.type })),
    files: files.map(f => ({ file: f.file, sha256: f.contentHash, bytes: Buffer.byteLength(f.text) })),
    configurations: config, ...(nativeInputs.length ? { nativeDeclarationInputs: nativeInputs } : {}),
    sourceHash: stableHash(files.map(f => [f.file, f.contentHash])),
    dependencyLocks: config.filter(f => f.file.endsWith('oh-package-lock.json5')), gaps };
  const started = performance.now();
  const run = await executeTask('scan', { projectRoot: root, files, product: product?.name, scanScope: 'project' });
  if (run.environment.moduleScopeHash !== scope.inputHash || nativeInputs.some(input =>
    !run.evidence.some(item => item.source === input.file && item.contentHash === input.sha256 && item.result === 'read')))
    throw Error('REAL_PROJECT_SCOPE_CHANGED');
  for (const file of [...manifest.files, ...config])
    if (contentHash(await fs.readFile(path.join(root, file.file))) !== file.sha256) throw Error('REAL_PROJECT_SOURCE_CHANGED');
  run.missing.push(...gaps); if (gaps.length) run.status = 'incomplete';
  // Reports contain locations and evidence hashes, never copies of complete source or signing configuration.
  function safe(value) {
    if (typeof value === 'string') return redact(value);
    if (Array.isArray(value)) return value.map(safe);
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, safe(item)]));
    return value;
  }
  const report = safe(run), reportText = JSON.stringify(report, null, 2) + '\n';
  const folder = path.join(output, id); await fs.mkdir(folder, { recursive: true });
  await fs.writeFile(path.join(folder, 'input-manifest.json'), JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' });
  await fs.writeFile(path.join(folder, 'scan.json'), reportText, { flag: 'wx' });
  await fs.writeFile(path.join(folder, 'truth-review.json'), JSON.stringify({ schemaVersion: 'quallens.real-project-truth/1',
    projectId: id, sourceHash: manifest.sourceHash, reviewerId: '', independent: false, reviewedAt: '', signature: '',
    files: manifest.files.map(f => ({ ...f, reviewed: false, expectedFindings: null })),
    boundary: 'Source-only worksheet without scan predictions. Truth and protocol must be independently reviewed and frozen before a fresh scored run; this exploratory scan is not an acceptance outcome.' }, null, 2) + '\n', { flag: 'wx' });
  await fs.writeFile(path.join(folder, 'review.json'), JSON.stringify({ schemaVersion: 'quallens.real-project-review/1',
    projectId: id, sourceHash: manifest.sourceHash, scanHash: contentHash(reportText), reviewerId: '', reviewerType: 'human',
    independent: false, reviewedAt: '', signature: '', status: 'pending-review',
    findings: report.findings.map(f => ({ id: f.id, ruleId: f.ruleId, file: f.file, range: f.range, verdict: null, note: '' })),
    files: manifest.files.map(f => ({ ...f, reviewed: false, missedFindings: [] })),
    boundary: 'Every source file needs independent truth review, including zero-finding files. Scan completion, disappearance and model review are not ground truth.' }, null, 2) + '\n', { flag: 'wx' });
  return { id, gitCommit: commit, product: product ?? null, files: files.length,
    sourceHash: manifest.sourceHash, inputManifestHash: contentHash(JSON.stringify(manifest, null, 2) + '\n'),
    reportHash: contentHash(reportText), status: report.status, findings: report.findings.length,
    high: report.findings.filter(f => f.severity === 'high').length, missing: report.missing,
    errors: report.errors, durationMs: Math.round(performance.now() - started),
    modules: manifest.modules, ruleCounts: Object.fromEntries([...new Set(report.findings.map(f => f.ruleId))]
      .sort().map(rule => [rule, report.findings.filter(f => f.ruleId === rule).length])),
    independentReview: 'pending', accuracy: null, crashTop1: null };
}
if (process.argv.includes('--observe')) {
  const args = process.argv.slice(process.argv.indexOf('--observe') + 1);
  const output = path.resolve(args.shift() ?? '');
  if (!args.length || !output || await fs.lstat(output).then(() => true, () => false)) throw Error('REAL_PROJECT_OUTPUT');
  const repo = process.cwd(), productSource = productIdentity(repo), results = [];
  await fs.mkdir(output, { recursive: true });
  for (const raw of args) {
    const root = path.resolve(raw), id = path.basename(root) === 'Application' ? 'hmCommunityApp' : path.basename(root);
    if (!/^[A-Za-z0-9_-]+$/.test(id) || results.some(r => r.id === id)) throw Error('REAL_PROJECT_ID');
    const result = await observeProject(root, output, id, productSource);
    results.push(result); console.log(JSON.stringify({ project: id, files: result.files, status: result.status, findings: result.findings, errors: result.errors.length }));
  }
  const summary = { schemaVersion: 'quallens.real-project-observation/1', generatedAt: new Date().toISOString(),
    productSource, results, status: 'awaiting-human-truth-and-fault-logs',
    gates: { sourceObservation: results.every(r => r.files > 0 && !r.errors.length), independentAccuracy: null, crashTop1: null },
    boundary: 'All three input projects were provided by the user. Current working-tree inputs are hash-bound and rechecked. These observations are not independent truth or accuracy acceptance.' };
  await fs.writeFile(path.join(output, 'summary.json'), JSON.stringify(summary, null, 2) + '\n', { flag: 'wx' });
}

if (!process.argv.includes('--observe')) throw Error('REAL_PROJECT_OBSERVE_REQUIRED');
