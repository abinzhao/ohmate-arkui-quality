import fs from 'node:fs/promises';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import os from 'node:os';
import { first, loadLocalConfig } from './local-config.mjs';
import { assertPreparedRelease, releaseScope } from './release-preparation.mjs';

const root = path.resolve(import.meta.dirname, '..');
const args = process.argv.slice(2);
const flag = name => args.includes(`--${name}`);
const value = name => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 && args[index + 1] && !args[index + 1].startsWith('--') ? args[index + 1] : undefined;
};
if (flag('help')) {
  console.log(`用法：pnpm release:atomgit [--apply] [--tag vX.Y.Z] [--notes-file <文件>]
  [--owner <空间>] [--repo <仓库>] [--ref <分支或提交>] [--skip-build] [--allow-dirty]
  [--no-publish] [--publish-targets npm,ohpm,ide,dsh-index]

默认只输出计划，不创建标签、不构建、不上传、不发布。
--apply 需要真实 TTY、ATOMGIT_TOKEN 和 pnpm release:all --prepare 生成的当前候选回执；发布已冻结的产物。
前置验证（pnpm check、release:check、release:readiness、acceptance:gate、CI/宿主/设备/性能/独立复核）已在发布准备阶段完成，发布执行阶段不再重复。平台发布默认执行；缺少平台凭据或只想发布 AtomGit Release 时使用 --no-publish。
平台发布默认执行；缺少平台凭据或只想发布 AtomGit Release 时使用 --no-publish。
单独重试平台发布：pnpm publish:dist --apply。
若源码或产物变化，重新生成发行回执与当前证据，再执行 --prepare。
可选环境变量：ATOMGIT_TOKEN、ATOMGIT_OWNER、ATOMGIT_REPO、ATOMGIT_API、ATOMGIT_REF、
QUALLENS_IDE_MARKET_TOKEN、QUALLENS_IDE_PLUGIN_ID、QUALLENS_NPM_REGISTRY、QUALLENS_OHPM_REGISTRY。
以上配置也可写入仓库根 .constant（已忽略，不提交）；同名环境变量优先。`);
  process.exit(0);
}
const apply = flag('apply');
if (apply && !process.stdin.isTTY) throw Error('RELEASE_TTY: --apply 需要真实终端确认');
const meta = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
const version = meta.version;
const scope = releaseScope(version);
if (scope.stage === 'candidate' && flag('publish-targets')) throw Error('RELEASE_RC_CHANNEL');
const noMarket = scope.stage === 'candidate' || flag('no-publish');
const tag = value('tag') ?? `v${version}`;
if (!/^v?\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?$/.test(tag)) throw Error(`RELEASE_TAG: 非法标签 ${tag}`);
const preparation = apply ? assertPreparedRelease(root, version, value('notes-file')) : undefined;
if (apply && flag('allow-dirty')) throw Error('RELEASE_DIRTY_OVERRIDE_DISABLED');
if (tag !== scope.tag) throw Error('RELEASE_TAG_NOT_FROZEN');
const local = apply ? loadLocalConfig(root) : undefined;
const setting = name => local?.get(name);
const tokenFile = process.env.ATOMGIT_TOKEN_FILE?.trim() || setting('ATOMGIT_TOKEN_FILE') || path.join(os.homedir(), '.atomgit-token');
const fileToken = apply ? await fs.readFile(tokenFile, 'utf8').then(value => value.trim()).catch(() => '') : '';
const configToken = setting('ATOMGIT_TOKEN');
const envToken = apply ? process.env.ATOMGIT_TOKEN?.trim() : undefined;
const token = envToken || configToken || fileToken;
const tokenSource = envToken ? 'env:ATOMGIT_TOKEN' : configToken ? 'file:.constant' : fileToken ? 'file:.atomgit-token' : 'missing';
if (apply && !token) throw Error('RELEASE_TOKEN: 未找到 ATOMGIT_TOKEN、.constant 中的 ATOMGIT_TOKEN 或 ~/.atomgit-token');
const apiBase = first(process.env.ATOMGIT_API, setting('ATOMGIT_API'), 'https://api.atomgit.com').replace(/\/$/, '');

function git(...command) {
  return execFileSync('git', command, { cwd: root, encoding: 'utf8' }).trim();
}
function remoteTarget() {
  // 显式命令行参数高于本机 .constant 默认值；环境变量仍可覆盖两者。
  const owner = first(process.env.ATOMGIT_OWNER, value('owner'), setting('ATOMGIT_OWNER'));
  const repo = first(process.env.ATOMGIT_REPO, value('repo'), setting('ATOMGIT_REPO'));
  if (owner && repo) return { owner, repo };
  let url = '';
  try { url = git('remote', 'get-url', 'origin'); } catch { /* no remote */ }
  const match = /(?:atomgit\.com[:/])([^/]+)\/([^/]+?)(?:\.git)?$/.exec(url);
  if (!match) throw Error('RELEASE_REMOTE: 未找到 AtomGit 远程仓库；请设置 ATOMGIT_OWNER/ATOMGIT_REPO');
  return { owner: owner || match[1], repo: repo || match[2] };
}
const target = remoteTarget();
const requestedRef = first(process.env.ATOMGIT_REF, setting('ATOMGIT_REF'), value('ref'));
const ref = preparation?.candidate.commit ?? (requestedRef || (() => {
  try { const branch = git('rev-parse', '--abbrev-ref', 'HEAD'); return branch === 'HEAD' ? git('rev-parse', 'HEAD') : branch; }
  catch { return 'main'; }
})());
if (preparation && requestedRef && requestedRef !== ref) throw Error('RELEASE_REF_NOT_FROZEN');
const commit = (() => { try { return git('rev-parse', 'HEAD'); } catch { return 'unknown'; } })();

function sha256(bytes) { return createHash('sha256').update(bytes).digest('hex'); }
function productNames() {
  return [
    `quallens-deveco-plugin-${version}.zip`,
    `quallens-cli-${version}.tgz`,
    `quallens-debug-kit-${version}.har`,
    `quallens-dsh-plugin-${version}.tgz`
  ];
}
async function artifacts() {
  const directory = path.join(root, 'dist', `quallens-${version}`);
  const result = [];
  for (const name of [...productNames(), 'SHA256SUMS']) {
    const file = path.join(directory, name);
    try {
      const bytes = await fs.readFile(file);
      result.push({ name, file, bytes: bytes.length, sha256: sha256(bytes) });
    } catch {
      if (apply) throw Error(`RELEASE_ARTIFACT: 缺少 ${name}，请先执行 pnpm build:dist`);
    }
  }
  return result;
}
const marketIndexName = 'dsh-market-index.json';
async function marketIndex() {
  const file = path.join(root, 'dist', `quallens-${version}`, marketIndexName);
  try {
    const bytes = await fs.readFile(file);
    return { name: marketIndexName, file, bytes: bytes.length, sha256: sha256(bytes) };
  } catch { return null; }
}
function sanitize(message) {
  return String(message).replaceAll(token ?? '\u0000', '[redacted]').replace(/access_token=[^&\s"']+/g, 'access_token=[redacted]').slice(0, 800);
}
async function api(pathname, { method = 'GET', body, query } = {}) {
  const url = new URL(pathname, apiBase);
  for (const [key, item] of Object.entries(query ?? {})) url.searchParams.set(key, String(item));
  if (token) url.searchParams.set('access_token', token);
  const response = await fetch(url, {
    method,
    headers: { Accept: 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined
  });
  const text = await response.text();
  let data;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  if (!response.ok) {
    const detail = data && typeof data === 'object' ? data.message ?? data.error_message ?? JSON.stringify(data) : String(data ?? '');
    throw Error(`ATOMGIT_${response.status}: ${sanitize(detail || response.statusText)}`);
  }
  return data;
}
async function tags() {
  const names = [];
  for (let page = 1; page <= 10; page++) {
    const rows = await api(`/api/v5/repos/${encodeURIComponent(target.owner)}/${encodeURIComponent(target.repo)}/tags`,
      { query: { page, per_page: 100 } });
    if (!Array.isArray(rows) || !rows.length) break;
    names.push(...rows.map(row => ({ name: row?.name, sha: row?.commit?.sha }))
      .filter(item => typeof item.name === 'string'));
    if (rows.length < 100) break;
  }
  return names;
}
async function release() {
  try {
    return await api(`/api/v5/repos/${encodeURIComponent(target.owner)}/${encodeURIComponent(target.repo)}/releases/tags/${encodeURIComponent(tag)}`);
  } catch (error) {
    if (/ATOMGIT_404/.test(String(error))) return null;
    throw error;
  }
}
const plannedIndex = await marketIndex();
const planned = [...await artifacts(), ...(plannedIndex ? [plannedIndex] : [])];
console.log(JSON.stringify({
  mode: apply ? 'apply' : 'dry-run',
  version, tag, ref, commit, repository: `${target.owner}/${target.repo}`, api: apiBase, tokenSource,
  artifacts: planned.map(({ name, bytes, sha256 }) => ({ name, bytes, sha256 })),
  publish: noMarket ? 'skipped' : 'npm,ohpm,ide,dsh-index',
  steps: [
    '校验工作区（--apply 时要求干净）',
    `创建或确认标签 ${tag}`,
    '核对准备回执及现有 dist（IDE ZIP、CLI TGZ、Debug Kit HAR、DSH TGZ）',
    '创建或核对同身份 Release',
    '上传缺失的发行产物、DSH 市场索引并校验附件列表',
    noMarket ? '跳过稳定市场' : '发布到 npm、ohpm、IDE 插件市场并刷新 DSH 市场索引'
  ]
}, null, 2));
if (!apply) process.exit(0);

// 发布执行阶段不重复前置验证：校验与证据冻结已在发布准备阶段完成；
// 此处只做发行资产身份/校验和读取与发布动作。
const index = await marketIndex();
if (!index) throw Error('RELEASE_INDEX_NOT_FROZEN');
const files = [...await artifacts(), index];
if (files.some(file => preparation.candidate.files[path.relative(root, file.file).split(path.sep).join('/')] !== file.sha256))
  throw Error('RELEASE_PREPARATION_STALE');
const required = new Set(productNames());
const productFiles = files.filter(file => required.has(file.name));
if (productFiles.length !== required.size) throw Error(`RELEASE_ARTIFACT: 需要 ${required.size} 个发行产物，实际 ${productFiles.length}`);
const sums = await fs.readFile(path.join(root, 'dist', `quallens-${version}`, 'SHA256SUMS'), 'utf8');
for (const file of productFiles)
  if (!sums.includes(`${file.sha256}  ${file.name}`)) throw Error(`RELEASE_CHECKSUM: ${file.name} 与 SHA256SUMS 不一致`);

// 产物与校验值由附件和回执承载，公开正文使用冻结的原文。
const description = preparation.publicBody;
const known = await tags();
const existingTag = known.find(item => item.name === tag);
if (existingTag) {
  if (existingTag.sha !== ref)
    throw Error(`RELEASE_TAG_MISMATCH: ${tag} 指向 ${existingTag.sha ?? '未知提交'}，候选提交 ${ref}`);
  console.log(`标签已存在：${tag}`);
} else {
  const created = await api(`/api/v5/repos/${encodeURIComponent(target.owner)}/${encodeURIComponent(target.repo)}/tags`, {
    method: 'POST',
    body: { refs: ref, tag_name: tag, tag_message: `QualLens 质镜 ${version} 发行` }
  });
  if (created?.commit?.sha !== ref) throw Error(`RELEASE_TAG_MISMATCH: 新标签 ${tag} 未确认指向候选提交`);
  console.log(`标签已创建：${tag}`);
}

const status = version.includes('-') ? 'pre' : 'latest';
const existing = await release();
if (!existing) {
  await api(`/api/v5/repos/${encodeURIComponent(target.owner)}/${encodeURIComponent(target.repo)}/releases`, {
    method: 'POST',
    body: { tag_name: tag, name: `QualLens ${version}`, body: description, target_commitish: ref, release_status: status }
  });
  console.log(`Release 已创建：${tag}`);
} else if (existing.tag_name !== tag || existing.release_status !== status || existing.body !== description) {
  throw Error('RELEASE_EXISTING_CONFLICT: 已有发行与冻结正文或阶段不一致');
}

const current = await release();
const uploaded = new Set((current?.assets ?? []).map(asset => asset?.name).filter(name => typeof name === 'string'));
async function verifyDownload(file) {
  const endpoint = `/api/v5/repos/${encodeURIComponent(target.owner)}/${encodeURIComponent(target.repo)}/releases/${encodeURIComponent(tag)}/attach_files/${encodeURIComponent(file.name)}/download`;
  const response = await fetch(new URL(endpoint, apiBase), { signal: AbortSignal.timeout(90000) });
  if (!response.ok || sha256(Buffer.from(await response.arrayBuffer())) !== file.sha256)
    throw Error(`RELEASE_DOWNLOAD_MISMATCH: ${file.name}`);
}
for (const file of files) if (uploaded.has(file.name)) await verifyDownload(file);
for (const file of files) {
  if (uploaded.has(file.name)) {
    console.log(`附件已存在，跳过：${file.name}`);
    continue;
  }
  const upload = await api(`/api/v5/repos/${encodeURIComponent(target.owner)}/${encodeURIComponent(target.repo)}` +
    `/releases/${encodeURIComponent(tag)}/upload_url`, { query: { file_name: file.name } });
  if (!upload?.url || typeof upload.url !== 'string') throw Error(`RELEASE_UPLOAD_URL: ${file.name}`);
  const bytes = await fs.readFile(file.file);
  if (sha256(bytes) !== file.sha256) throw Error('RELEASE_PREPARATION_STALE');
  const response = await fetch(upload.url, {
    method: 'PUT',
    // The presigned URL can bind Content-Type to the value from AtomGit.
    headers: upload.headers,
    body: bytes
  });
  if (!response.ok) throw Error(`RELEASE_UPLOAD: ${file.name} 返回 ${response.status}`);
  console.log(`附件已上传：${file.name}`);
}

const verified = await release();
const names = new Set((verified?.assets ?? []).map(asset => asset?.name));
const missing = files.map(file => file.name).filter(name => !names.has(name));
if (missing.length) throw Error(`RELEASE_VERIFY: 附件列表缺少 ${missing.join(', ')}`);
if (verified?.tag_name !== tag || verified.release_status !== status || verified.body !== description)
  throw Error('RELEASE_VERIFY: 发行标签、阶段或正文不匹配');
for (const file of files) if (!uploaded.has(file.name)) await verifyDownload(file);
if (!noMarket) {
  const publishArgs = [path.join(root, 'scripts/publish-dist.mjs'), '--apply'];
  const publishTargets = value('publish-targets');
  if (publishTargets) publishArgs.push('--targets', publishTargets);
  try {
    execFileSync(process.execPath, publishArgs, { cwd: root, stdio: 'inherit' });
  } catch {
    throw Error('RELEASE_PUBLISH: AtomGit Release 已上传，但平台发布未完成；修复凭据或平台问题后执行 pnpm publish:dist --apply 重试（已发布版本会跳过）');
  }
}
console.log(JSON.stringify({ status: 'completed', tag, publish: noMarket ? 'skipped' : 'completed',
  release: verified?.html_url ?? `https://atomgit.com/${target.owner}/${target.repo}/releases/tag/${tag}`,
  assets: files.map(file => ({ name: file.name, sha256: file.sha256 })) }, null, 2));
