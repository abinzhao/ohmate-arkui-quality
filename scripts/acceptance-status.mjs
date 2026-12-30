import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { auditReviewFile, privateJson, verifyReviewerSignature } from './independent-review.mjs';
import { currentDeviceRun, deviceHapIdentity } from './device-evidence.mjs';

export const LEVELS = ['logic', 'host', 'device', 'independent'];
export const CAPABILITIES = ['scan', 'fault', 'deep', 'docs', 'design-review', 'ui-design', 'assets',
  'appgallery', 'debug-kit', 'governance', 'test-run', 'ide-cli-hvigor', 'dsh', 'knowledge', 'ai-runtime'];
export const sha256 = value => createHash('sha256').update(value).digest('hex');
const validHash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const text = value => typeof value === 'string' && !!value.trim();
const statuses = { verified: '已验证（所述范围）', historical: '历史证据', unverified: '未验证', failed: '未通过' };

/** 发行文档单独计入包装身份；不会因改发行说明而作废同源码的运行证据。 */
export function productIdentity(root) {
  const names = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'], { cwd: root })
    .toString().split('\0');
  const groups = { runtime: [], demo: [], build: [], packaging: [] };
  const platform = 'packages/QualLensDebugKit/';
  const rootBuild = ['package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'tsconfig.json'];
  for (const name of [...new Set(names)].sort()) {
    let group;
    if (/^(?:CHANGELOG\.md|README(?:\.en)?\.md|LICENSE(?:\.md)?|NOTICE(?:\.md)?|sbom\.json)$/.test(name) ||
      /^packages\/(?:[^/]+\/|QualLensDebugKit\/debugkit\/)(?:readme(?:\.en)?\.md|changelog\.md|license|cordis\.patch\.yml)$/i.test(name) ||
      /^docs\/releases\/[^/]+\.md$/.test(name) ||
      /^docs\/user\/(?:cli|ide-plugin|dsh-plugin)\.md$/.test(name)) group = 'packaging';
    else if (/^packages\/[^/]+\/(?:src|resources)\//.test(name) || name.startsWith('adapters/deveco/src/main/') ||
      /^packages\/QualLensDebugKit\/debugkit\/(?:src\/main\/|Index\.ets$)/.test(name)) group = 'runtime';
    else if (/^(?:AppScope\/|(?:entry|largefixture)\/src\/main\/)/.test(name.slice(platform.length)) &&
      name.startsWith(platform)) group = 'demo';
    else if (rootBuild.includes(name) || /^packages\/[^/]+\/package\.json$/.test(name) ||
      /^adapters\/deveco\/(?!src\/).+/.test(name) ||
      /^scripts\/(?:build(?:-[^/]+)?|gradle|package-dist|bundle|zip-archive|dsh-market-index)\.mjs$/.test(name) ||
      /^packages\/QualLensDebugKit\/(?:hvigor\/hvigor-config\.json5|(?:[^/]+\/)?(?:build-profile\.json5|oh-package(?:-lock)?\.json5|hvigorfile\.ts|quallens\.config\.json5|[^/]*rules\.txt))$/.test(name)) group = 'build';
    if (group) {
      let hash;
      try { hash = sha256(readLocal(root, name)); }
      catch (error) { if (error.code !== 'ENOENT') throw error; hash = null; }
      groups[group].push([name, hash]);
    }
  }
  const section = entries => ({ sha256: sha256(JSON.stringify(entries)), files: entries.length });
  const { runtime, demo, build, packaging } = groups;
  return { ...section([...runtime, ...demo, ...build]), runtime: section(runtime), demo: section(demo),
    build: section(build), packaging: section(packaging) };
}
/** No symlink ancestor and no repository escape, even when the final file is ordinary. */
export function readLocal(root, relative, maxBytes = 128 * 1024 * 1024) {
  if (!text(relative) || path.isAbsolute(relative) || relative.includes('\\') ||
    relative.split('/').some(part => !part || ['.', '..'].includes(part))) throw Error('ACCEPTANCE_PATH');
  let file = root;
  for (const part of relative.split('/')) {
    file = path.join(file, part);
    if (fs.lstatSync(file).isSymbolicLink()) throw Error('ACCEPTANCE_SYMLINK');
  }
  const stat = fs.statSync(file);
  if (!stat.isFile() || stat.size > maxBytes) throw Error('ACCEPTANCE_FILE');
  return fs.readFileSync(file);
}

/** 刷新仅登记与当前源码和包装一致的四件套，历史目录不得参与。 */
export function currentDistributionArtifacts(root, receipt, version, current) {
  if (!/^\d+\.\d+\.\d+(?:-[A-Za-z0-9.-]+)?$/u.test(version) ||
    receipt?.schemaVersion !== 'quallens.distribution-source/2' || receipt.version !== version ||
    receipt.productSource?.sha256 !== current.sha256 || receipt.productSource?.files !== current.files ||
    receipt.productSource?.packaging?.sha256 !== current.packaging.sha256 ||
    !Array.isArray(receipt.files) || receipt.files.length !== 4)
    throw Error('ACCEPTANCE_REFRESH_DISTRIBUTION');
  const expected = {
    plugin: `quallens-deveco-plugin-${version}.zip`, har: `quallens-debug-kit-${version}.har`,
    cli: `quallens-cli-${version}.tgz`, dsh: `quallens-dsh-plugin-${version}.tgz`
  };
  return Object.entries(expected).map(([id, name]) => {
    const row = receipt.files.find(item => item?.id === id);
    const relative = `dist/quallens-${version}/${name}`;
    if (row?.name !== name || !validHash(row.sha256)) throw Error(`ACCEPTANCE_REFRESH_ARTIFACT:${id}`);
    const bytes = readLocal(root, relative);
    if (bytes.length !== row.bytes || sha256(bytes) !== row.sha256) throw Error(`ACCEPTANCE_REFRESH_ARTIFACT:${id}`);
    return { id, path: relative, sha256: row.sha256 };
  });
}

/** 显式输入当前验收记录；DevEco 摘要和明细须成对登记。 */
export function hostRefreshInputs(args) {
  const flags = { '--host-summary': 'hostSummaryPath', '--host-acceptance': 'hostAcceptancePath', '--dsh-host': 'dshHostPath' };
  const result = {};
  for (let index = 0; index < args.length; index += 2) {
    const flag = args[index], value = args[index + 1];
    if (!Object.hasOwn(flags, flag) || !value || value.startsWith('-') || Object.hasOwn(result, flags[flag]))
      throw Error('ACCEPTANCE_REFRESH_HOST_ARGS');
    result[flags[flag]] = value;
  }
  if (!!result.hostSummaryPath !== !!result.hostAcceptancePath) throw Error('ACCEPTANCE_REFRESH_HOST_ARGS');
  return result;
}

function pointer(value, key) {
  if (key === '') return value;
  if (typeof key !== 'string' || !key.startsWith('/') || /~(?![01])/.test(key)) throw Error('ACCEPTANCE_POINTER');
  for (const part of key.slice(1).split('/').map(part => part.replace(/~1/g, '/').replace(/~0/g, '~'))) {
    if (!value || typeof value !== 'object' || !Object.hasOwn(value, part)) throw Error('ACCEPTANCE_POINTER');
    value = value[part];
  }
  return value;
}
export function inspectMatrix(root, manifest, current = productIdentity(root)) {
  const errors = [], evidence = new Map(), artifacts = new Map(), haps = new Map();
  if (manifest?.schemaVersion !== 'quallens.capability-matrix/1' || !validHash(manifest.productSource?.sha256) ||
    !/^[a-f0-9]{40}$/.test(manifest.baselineCommit ?? '') || !text(manifest.assessedAt)) errors.push('MATRIX_IDENTITY');
  if (manifest.productSource?.sha256 !== current.sha256) errors.push('PRODUCT_SOURCE_CHANGED');
  for (const artifact of manifest.artifacts ?? []) {
    if (!text(artifact.id) || artifacts.has(artifact.id) || !validHash(artifact.sha256)) { errors.push('ARTIFACT_SCHEMA'); continue; }
    try {
      const bytes = readLocal(root, artifact.path);
      const matches = sha256(bytes) === artifact.sha256;
      artifacts.set(artifact.id, matches);
      if (matches && artifact.path.endsWith('.hap')) {
        try {
          const identity = deviceHapIdentity(bytes);
          if (identity.version === JSON.parse(readLocal(root, 'package.json')).version) haps.set(artifact.id, identity);
        } catch { /* 设备证据不接受不能校验构建标识的 HAP。 */ }
      }
    }
    catch { artifacts.set(artifact.id, false); }
  }
  for (const record of manifest.evidence ?? []) {
    if (!text(record.id) || evidence.has(record.id) || !LEVELS.includes(record.level) ||
      !['verified', 'historical', 'unverified', 'failed'].includes(record.status) || !text(record.scope) ||
      !text(record.boundary) || !Array.isArray(record.files) || !Array.isArray(record.artifactIds)) {
      errors.push(`EVIDENCE_SCHEMA:${record.id ?? '?'}`); continue;
    }
    let status = record.status, reasons = [];
    const deviceApis = new Set();
    if (status === 'verified' && (!record.files.length || !validHash(record.productSourceHash))) {
      errors.push(`EVIDENCE_IDENTITY:${record.id}`); status = 'unverified';
    }
    for (const file of record.files) {
      if (!validHash(file.sha256)) { errors.push(`EVIDENCE_HASH:${record.id}`); status = 'unverified'; continue; }
      try {
        const data = readLocal(root, file.path, 8 * 1024 * 1024);
        if (sha256(data) !== file.sha256) { status = 'unverified'; reasons.push(`${file.path} 身份变化`); }
        if (status === 'verified' && record.level === 'device' && file.path.endsWith('.json')) {
          const device = JSON.parse(data.toString('utf8'));
          for (const id of record.artifactIds) {
            const api = currentDeviceRun(device, haps.get(id), current.sha256);
            if (api !== undefined) deviceApis.add(api);
          }
        }
        for (const check of file.checks ?? [])
          if (JSON.stringify(pointer(JSON.parse(data.toString('utf8')), check.pointer)) !== JSON.stringify(check.equals)) {
            status = 'unverified'; reasons.push(`${file.path} 结果不符合约定`);
          }
      } catch { status = 'unverified'; reasons.push(`${file.path} 无法安全核验`); }
    }
    for (const id of record.artifactIds) {
      if (!artifacts.has(id)) errors.push(`ARTIFACT_REFERENCE:${id}`);
      if (!artifacts.get(id)) { status = 'unverified'; reasons.push(`${id} 当前产物缺失或身份变化`); }
    }
    if (status === 'verified' && record.productSourceHash !== current.sha256) {
      status = 'historical'; reasons.push('未绑定当前产品源码');
    }
    if (status === 'verified' && record.level === 'device' && !deviceApis.size) {
      status = 'unverified'; reasons.push('缺少当前 HAP 字节、运行时构建标识或完整设备步骤');
    }
    // A human-reviewed independent result must come through the independent gate, never a matrix declaration.
    if (record.level === 'independent' && status === 'verified') {
      errors.push(`INDEPENDENT_GATE_REQUIRED:${record.id}`); status = 'unverified';
    }
    evidence.set(record.id, { ...record, status, reasons, deviceApis: [...deviceApis] });
  }
  const seen = new Set(), capabilities = [];
  for (const capability of manifest.capabilities ?? []) {
    if (!CAPABILITIES.includes(capability.id) || seen.has(capability.id) || !text(capability.title) ||
      !text(capability.scope) || !Array.isArray(capability.entrypoints) || !capability.entrypoints.length ||
      !Array.isArray(capability.gaps) || !capability.gaps.every(text)) {
      errors.push(`CAPABILITY_SCHEMA:${capability.id ?? '?'}`); continue;
    }
    seen.add(capability.id);
    for (const file of capability.entrypoints) try { readLocal(root, file); } catch { errors.push(`ENTRYPOINT:${file}`); }
    const levels = {};
    for (const level of LEVELS) {
      const ids = capability.evidence?.[level];
      if (!Array.isArray(ids)) { errors.push(`LEVEL_REQUIRED:${capability.id}:${level}`); levels[level] = 'unverified'; continue; }
      const values = ids.map(id => evidence.get(id));
      if (values.some(record => !record || record.level !== level)) errors.push(`EVIDENCE_REFERENCE:${capability.id}:${level}`);
      levels[level] = values.length && values.every(record => record?.status === 'verified') ? 'verified' :
        values.some(record => record?.status === 'failed') ? 'failed' :
        values.some(record => record?.status === 'historical') ? 'historical' : 'unverified';
    }
    capabilities.push({ ...capability, levels });
  }
  for (const id of CAPABILITIES) if (!seen.has(id)) errors.push(`CAPABILITY_MISSING:${id}`);
  return { schemaVersion: 'quallens.acceptance-status/1', assessedAt: manifest.assessedAt,
    baselineCommit: manifest.baselineCommit, productSource: current, matrixValid: !errors.length,
    errors: [...new Set(errors)], evidence: [...evidence.values()], capabilities,
    exits: { capabilityMatrix: errors.length ? 'failed' : 'passed', independentRealProject: 'unverified', overall: 'incomplete' } };
}
/** Re-run the existing frozen evaluator; declarations or a hand-written pass JSON cannot satisfy the gate. */
export function inspectIndependent(root, recordFile, sourceHash, trustFile = process.env.QUALLENS_REVIEWER_TRUST) {
  if (!recordFile) return { status: 'unverified', issues: ['REAL_PROJECT_REVIEW_AND_FAULT_LOGS_REQUIRED'] };
  try {
    const audit = auditReviewFile(recordFile), { value: record, hash } = privateJson(recordFile);
    if (!audit.structurallyVerified) return { status: 'failed', evidenceTier: 'developer-run', issues: audit.issues };
    if (audit.recordHash !== hash) return { status: 'failed', issues: ['REVIEW_RECORD_CHANGED'] };
    if (!trustFile || !verifyReviewerSignature(record, privateJson(trustFile).value))
      return { status: 'unverified', evidenceTier: 'structural-only', issues: ['TRUSTED_EXTERNAL_SIGNATURE_REQUIRED'] };
    const e = record.evaluation, base = path.dirname(path.resolve(recordFile));
    if (!e || e.productSourceHash !== sourceHash || !e.developmentProject || !e.outcomesPath || !e.knowledgePath)
      return { status: 'failed', issues: ['EVALUATION_INPUT_IDENTITY_REQUIRED'] };
    const resolve = relative => {
      if (!text(relative) || path.isAbsolute(relative) || relative.includes('\\') || relative.split('/').includes('..')) throw Error('EVALUATION_PATH');
      return path.resolve(base, relative);
    };
    const knowledgeFile = resolve(e.knowledgePath), outcomesFile = resolve(e.outcomesPath);
    if (sha256(readLocal(base, e.knowledgePath, 24 * 1024 * 1024)) !== e.knowledgeHash || privateJson(outcomesFile).hash !== e.outcomesHash)
      return { status: 'failed', issues: ['EVALUATION_FILE_CHANGED'] };
    const ledger = privateJson(path.join(e.developmentProject, '.quallens/agent/development-exposure.json'));
    if (ledger.hash !== e.developmentExposureHash) return { status: 'failed', issues: ['DEVELOPMENT_EXPOSURE_CHANGED'] };
    const output = execFileSync(process.execPath, [path.join(root, 'packages/QualLensDebugKit/validation/run.mjs'),
      'evaluate.mjs', audit.suitePath, outcomesFile, knowledgeFile, e.developmentProject],
      { cwd: root, encoding: 'utf8', timeout: 120000, maxBuffer: 8 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
    const score = JSON.parse(output);
    if (score.audit?.officialEligible !== true || score.status !== 'passed' ||
      score.gates?.double80 !== true || score.gates?.double90 !== true)
      return { status: 'failed', issues: ['INDEPENDENT_THRESHOLDS_OR_QUALIFICATION'], gates: score.gates };
    return { status: 'passed', evidenceTier: 'externally-attested', issues: [], gates: score.gates, recordHash: audit.recordHash,
      boundary: '已验证配置的外部公钥签名并复算冻结指标；公钥归属和与作者无利益冲突须由组织事先核验。' };
  } catch (error) { return { status: 'failed', issues: [error.code ?? error.message] }; }
}
export function matrixDocumentCurrent(root, report) {
  try { return readLocal(root, 'docs/acceptance/STATUS.md', 2 * 1024 * 1024).toString('utf8') === renderMatrix(report); }
  catch { return false; }
}
const faultClasses = new Map([['mechanism', 'mechanisms'], ['signal', 'signals'],
  ['fault-classification', 'faultClassifications'], ['static-risk', 'staticRisks'], ['procedure', 'procedures']]);
export function validFaultLibrary(row) {
  const counts = row?.counts;
  return validHash(row?.sourceHash) && counts?.team === 0 && Number.isSafeInteger(counts.total) &&
    counts.total >= 50 && row.uniqueIds === counts.total && counts.mechanisms >= 60 &&
    [...faultClasses.values()].every(key => Number.isSafeInteger(counts[key]) && counts[key] >= 0) &&
    row.categoryTotal === counts.total && [...faultClasses.values()].reduce((n, key) => n + counts[key], 0) === counts.total;
}
/** 对同一构建态目录逐页重新计数；摘要字段本身不能证明某个 ID 是直接机制。 */
export function collectFaultLibrary(readPage) {
  const ids = new Set(), actual = Object.fromEntries([...faultClasses.values()].map(key => [key, 0]));
  let first;
  do {
    const page = readPage(ids.size);
    first ??= page;
    if (!page?.ruleCatalog || !validHash(page.sourceHash) || page.sourceHash !== first.sourceHash ||
        page.offset !== ids.size || page.total !== first.total || !Number.isSafeInteger(page.total) ||
        page.total !== page.counts?.total || !Array.isArray(page.items) || !page.items.length ||
        ids.size + page.items.length > page.total || ['team', ...Object.keys(actual)].some(k => page.counts[k] !== first.counts[k]))
      throw Error('ACCEPTANCE_PROOF_FAULT_LIBRARY_PAGE');
    for (const item of page.items) {
      const key = faultClasses.get(item?.classification);
      if (!key || !item.faultRule || item.sourceHash !== page.sourceHash || !text(item.id) || ids.has(item.id))
        throw Error('ACCEPTANCE_PROOF_FAULT_LIBRARY_ITEM');
      ids.add(item.id); actual[key]++;
    }
  } while (ids.size < first.total);
  const row = { sourceHash: first.sourceHash, uniqueIds: ids.size,
    categoryTotal: Object.values(actual).reduce((a, b) => a + b, 0), counts: first.counts };
  if (!validFaultLibrary(row) || Object.keys(actual).some(k => actual[k] !== row.counts[k]))
    throw Error('ACCEPTANCE_PROOF_FAULT_LIBRARY_COUNTS');
  return row;
}
/** 分页前后复核真正执行的 CLI 字节，刷新矩阵时不得把旧目录改绑到新构建。 */
export function collectBuiltFaultLibrary(root) {
  const name = 'build/node/quallens.mjs', hash = () => sha256(readLocal(root, name));
  const runtimeSha256 = hash();
  const proof = collectFaultLibrary(offset => {
    if (hash() !== runtimeSha256) throw Error('ACCEPTANCE_PROOF_FAULT_LIBRARY_RUNTIME');
    const result = JSON.parse(execFileSync(process.execPath, [path.join(root, name), 'rules', 'catalog',
      '--format', 'json', '--limit', '100', '--offset', String(offset)],
      { cwd: root, encoding: 'utf8', timeout: 120000, maxBuffer: 16 * 1024 * 1024 }));
    if (result.status !== 'completed' || result.data?.status !== 'completed') throw Error('ACCEPTANCE_PROOF_FAULT_LIBRARY_RUN');
    return result.data.data;
  });
  if (hash() !== runtimeSha256) throw Error('ACCEPTANCE_PROOF_FAULT_LIBRARY_RUNTIME');
  return { ...proof, runtimeSha256 };
}
/** Accuracy cannot replace current compilation or minimum-device execution. */
export function inspectTopic4(report, manifest) {
  const evidence = new Map(report.evidence.map(record => [record.id, record]));
  const qualified = (record, id) => {
    const checks = record.files.flatMap(file => file.checks ?? []);
    if (id === 'docsExamples') return checks.some(check => check.pointer.endsWith('/compilation/exitCode') && check.equals === 0);
    if (id === 'faultLibrary') {
      const runtime = manifest.artifacts?.find(artifact => artifact.id === 'cli-runtime')?.sha256;
      return validHash(runtime) && record.artifactIds.includes('cli-runtime') &&
        checks.some(check => check.pointer === '/faultLibrary' && validFaultLibrary(check.equals) && check.equals.runtimeSha256 === runtime);
    }
    return record.deviceApis?.some(api => id === 'api20Device' ? api === 20 : api === 20 || api === 26);
  };
  const requirements = [
    { id: 'independentAccuracy', title: '发现率/根因独立准确率', level: 'independent' },
    { id: 'docsExamples', title: '当前工程及真实工程示例编译', level: 'logic' },
    { id: 'debugKitDevice', title: 'Debug Kit 设备业务运行', level: 'device' },
    { id: 'faultLibrary', title: '故障库构建态条数', level: 'logic' },
    { id: 'api20Device', title: 'API20 实际运行', level: 'device' }
  ].map(requirement => {
    const ids = manifest.topic4?.[requirement.id];
    const apis = new Set(Array.isArray(ids) ? ids.flatMap(id => evidence.get(id)?.deviceApis ?? []) : []);
    const passed = requirement.id === 'independentAccuracy' ? report.independent?.status === 'passed' :
      Array.isArray(ids) && ids.length > 0 && ids.every(id => evidence.get(id)?.level === requirement.level &&
        evidence.get(id)?.status === 'verified' && qualified(evidence.get(id), requirement.id)) &&
      (requirement.id !== 'debugKitDevice' || (apis.has(20) && apis.has(26)));
    return { ...requirement, status: passed ? 'verified' : 'unverified', evidenceIds: Array.isArray(ids) ? ids : [] };
  });
  return { status: requirements.every(requirement => requirement.status === 'verified') ? 'passed' : 'incomplete', requirements };
}
function cell(value) { return String(value).replaceAll('|', '\\|').replaceAll('\n', ' '); }
export function renderMatrix(report) {
  const lines = ['# 当前验收出口与能力矩阵', '', `评估时间：${report.assessedAt}；基线提交：\`${report.baselineCommit}\`。`, '',
    `产品源码身份：\`${report.productSource.sha256}\`（${report.productSource.files} 份文件）。`, '',
    `矩阵一致性：**${report.exits.capabilityMatrix}**；独立真实工程评测：**${report.exits.independentRealProject}**；P0 整体：**${report.exits.overall}**。`, '',
    '“已验证”仅指证据所述范围；逻辑回归、合成宿主任务、截图与设备冒烟不能替代独立准确率或完整设备验收。缺失与历史证据不会自动升级。', '',
    '| 能力 | 当前范围 | 源码入口 | 逻辑 | 宿主 | 设备 | 独立评测 | 验收缺口 |', '|---|---|---|---|---|---|---|---|'];
  const stale = report.errors.includes('PRODUCT_SOURCE_CHANGED');
  for (const c of report.capabilities) lines.push(`| ${cell(c.title)} | ${cell(c.scope)} | 已存在 | ${LEVELS.map(l => statuses[c.levels[l]]).join(' | ')} | ${cell(c.gaps.length && stale ? '历史备注：' + c.gaps.join('；') : c.gaps.join('；'))} |`);
  lines.push('', '## 证据范围与身份', '', '| 证据 | 状态 | 验证范围 | 限制 |', '|---|---|---|---|');
  for (const e of report.evidence) lines.push(`| ${cell(e.id)} | ${statuses[e.status]} | ${cell(e.scope)} | ${cell([e.boundary, ...e.reasons].join('；'))} |`);
  if (report.topic4) {
    lines.push('', '## 课题 4 完整出口', '', '| 要求 | 状态 | 当前证据 |', '|---|---|---|');
    for (const requirement of report.topic4.requirements)
      lines.push(`| ${cell(requirement.title)} | ${statuses[requirement.status]} | ${cell(requirement.evidenceIds.join('、') || '独立评测门禁或待提供')} |`);
  }
  if (report.errors.length) lines.push('', '## 一致性错误', '', ...report.errors.map(e => `- ${e}`));
  lines.push('', '## P0 完成标准', '',
    '1. 矩阵覆盖全部当前能力，绑定产品源码、产物和证据文件身份，过期/缺失/失败准确显示；矩阵检查退出 0。',
    '2. 独立真实工程样本、源码/锁文件快照、真实故障日志、持久开发曝光、非作者人工复核及逐例运行报告齐备；可信外部签名、独立资格审计与双80/双90门禁通过。',
    '3. 两项通过且课题4当前示例编译、API20/API26设备业务和故障库证据齐备，才允许总出口通过。矩阵准确显示未验收项不等于产品整体验收通过。', '',
    '本文件由 `pnpm acceptance:status --write` 生成；事实源为 capabilities.json。不得手工把未验证改为通过。', '');
  return lines.join('\n');
}
const script = fileURLToPath(import.meta.url);
// 被验证 runner 打包后 argv[1] 也是 bundle 入口；只在直接执行本脚本时进入 CLI。
if (path.basename(process.argv[1] ?? '') === 'acceptance-status.mjs' && path.resolve(process.argv[1] ?? '') === script) {
  const root = path.resolve(path.dirname(script), '..');
  const manifest = JSON.parse(readLocal(root, 'docs/acceptance/capabilities.json', 2 * 1024 * 1024));
  const report = inspectMatrix(root, manifest);
  const recordIndex = process.argv.indexOf('--record');
  // When no --record is supplied, prefer the canonical current review packet so that
  // status/check/gate all reflect the same reviewed evidence. Absent packet stays unverified.
  const currentRecord = path.join(root, 'build/independent-review/current/reviewer-record.json');
  const recordFile = recordIndex >= 0 ? process.argv[recordIndex + 1] : (fs.existsSync(currentRecord) ? currentRecord : undefined);
  report.independent = inspectIndependent(root, recordFile, report.productSource.sha256);
  report.exits.independentRealProject = report.independent.status;
  report.topic4 = inspectTopic4(report, manifest);
  if (report.matrixValid && report.topic4.status === 'passed') report.exits.overall = 'passed';
  if (!process.argv.includes('--write') && (recordIndex < 0 || process.argv.includes('--require-current-document')) &&
    !matrixDocumentCurrent(root, report)) {
    report.errors.push('SAVED_MATRIX_STALE_OR_MISSING'); report.matrixValid = false; report.exits.capabilityMatrix = 'failed';
  }
  if (process.argv.includes('--write')) fs.writeFileSync(path.join(root, 'docs/acceptance/STATUS.md'), renderMatrix(report));
  if (process.argv.includes('--json')) console.log(JSON.stringify(report, null, 2));
  else console.log(`matrix: ${report.exits.capabilityMatrix}\nindependent-real-project: ${report.exits.independentRealProject}\np0: ${report.exits.overall}\n${report.errors.join('\n')}`.trim());
  process.exitCode = report.matrixValid ? (process.argv.includes('--require-complete') && report.exits.overall !== 'passed' ? 2 : 0) : 1;
}
