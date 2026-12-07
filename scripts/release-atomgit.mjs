import fs from 'node:fs/promises';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import os from 'node:os';
import { writeMarketIndex } from './dsh-market-index.mjs';
import { first, loadLocalConfig } from './local-config.mjs';

const root = path.resolve(import.meta.dirname, '..');
const local = loadLocalConfig(root);
const setting = name => local.get(name);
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
--apply 需要真实 TTY 与 ATOMGIT_TOKEN；会依次执行：校验工作区 → 创建/确认标签 → pnpm build:dist → release:check → 创建或更新 Release → 上传四个发行产物与 DSH 市场索引 → 发布到 npm/ohpm/IDE 插件市场。
平台发布默认执行；缺少平台凭据或只想发布 AtomGit Release 时使用 --no-publish。
单独重试平台发布：pnpm publish:dist --apply。
构建后若发行回执或能力矩阵仍指向旧源码，需先执行 pnpm release:receipt、提交回执并刷新验收矩阵，再用 --skip-build 重试。
可选环境变量：ATOMGIT_TOKEN、ATOMGIT_OWNER、ATOMGIT_REPO、ATOMGIT_API、ATOMGIT_REF、
QUALLENS_IDE_MARKET_TOKEN、QUALLENS_IDE_PLUGIN_ID、QUALLENS_NPM_REGISTRY、QUALLENS_OHPM_REGISTRY。
以上配置也可写入仓库根 .constant（已忽略，不提交）；同名环境变量优先。`);
  process.exit(0);
}
const apply = flag('apply');
if (apply && !process.stdin.isTTY) throw Error('RELEASE_TTY: --apply 需要真实终端确认');
const tokenFile = process.env.ATOMGIT_TOKEN_FILE?.trim() || setting('ATOMGIT_TOKEN_FILE') || path.join(os.homedir(), '.atomgit-token');
const fileToken = await fs.readFile(tokenFile, 'utf8').then(value => value.trim()).catch(() => '');
const configToken = setting('ATOMGIT_TOKEN');
const token = process.env.ATOMGIT_TOKEN?.trim() || configToken || fileToken;
const tokenSource = process.env.ATOMGIT_TOKEN?.trim() ? 'env:ATOMGIT_TOKEN' : configToken ? 'file:.constant' : fileToken ? 'file:.atomgit-token' : 'missing';
if (apply && !token) throw Error('RELEASE_TOKEN: 未找到 ATOMGIT_TOKEN、.constant 中的 ATOMGIT_TOKEN 或 ~/.atomgit-token');
const apiBase = first(process.env.ATOMGIT_API, setting('ATOMGIT_API'), 'https://api.atomgit.com').replace(/\/$/, '');
const meta = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
const version = meta.version;
const tag = value('tag') ?? `v${version}`;
if (!/^v?\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?$/.test(tag)) throw Error(`RELEASE_TAG: 非法标签 ${tag}`);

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
const ref = first(process.env.ATOMGIT_REF, setting('ATOMGIT_REF'), value('ref')) || (() => {
  try { const branch = git('rev-parse', '--abbrev-ref', 'HEAD'); return branch === 'HEAD' ? git('rev-parse', 'HEAD') : branch; }
  catch { return 'main'; }
})();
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
  for (const name of productNames()) {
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
async function ensureMarketIndex() {
  let artifact = await marketIndex();
  if (artifact) {
    try {
      const index = JSON.parse(await fs.readFile(artifact.file, 'utf8'));
      if (index?.plugins?.[0]?.versions?.[0]?.version === version) return artifact;
    } catch { /* regenerate an unreadable or stale index */ }
  }
  const packageJson = JSON.parse(await fs.readFile(path.join(root, 'packages/dsh-plugin/package.json'), 'utf8'));
  await writeMarketIndex(path.join(root, 'dist', `quallens-${version}`, marketIndexName), { version, packageJson, root });
  artifact = await marketIndex();
  return artifact;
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
async function body() {
  const notesFile = value('notes-file');
  const notes = notesFile ? await fs.readFile(path.resolve(notesFile), 'utf8') : '';
  const index = await marketIndex();
  const files = [...await artifacts(), ...(index ? [index] : [])];
  return `${notes ? `${notes.trim()}\n\n` : ''}## QualLens ${version}\n\n` +
    `- 标签：${tag}\n- 提交：${commit}\n- 产物：\n` +
    (files.length ? files.map(file => `  - ${file.name} · ${file.bytes} bytes · ${file.sha256}`).join('\n') :
      '  - 构建后写入（当前尚未生成 dist）') + '\n';
}

const plannedIndex = await marketIndex();
const planned = [...await artifacts(), ...(plannedIndex ? [plannedIndex] : [])];
console.log(JSON.stringify({
  mode: apply ? 'apply' : 'dry-run',
  version, tag, ref, commit, repository: `${target.owner}/${target.repo}`, api: apiBase, tokenSource,
  artifacts: planned.map(({ name, bytes, sha256 }) => ({ name, bytes, sha256 })),
  publish: flag('no-publish') ? 'skipped' : 'npm,ohpm,ide,dsh-index',
  steps: [
    '校验工作区（--apply 时要求干净）',
    `创建或确认标签 ${tag}`,
    flag('skip-build') ? '跳过构建，使用现有 dist' : '执行 pnpm build:dist（IDE ZIP、CLI TGZ、Debug Kit HAR、DSH TGZ）',
    '执行 release:check（版本、产物、回执、能力矩阵一致性）',
    '创建或更新 Release',
    '上传缺失的发行产物、DSH 市场索引并校验附件列表',
    flag('no-publish') ? '跳过平台发布（--no-publish）' : '发布到 npm、ohpm、IDE 插件市场并刷新 DSH 市场索引'
  ]
}, null, 2));
if (!apply) process.exit(0);

if (!flag('allow-dirty')) {
  const dirty = git('status', '--porcelain');
  if (dirty) throw Error('RELEASE_DIRTY: 工作区存在未提交改动；提交后再发布，或显式使用 --allow-dirty');
}
if (!flag('skip-build')) {
  const pnpm = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm';
  execFileSync(pnpm, ['build:dist'], { cwd: root, stdio: 'inherit' });
}
try {
  execFileSync(process.execPath, [path.join(root, 'scripts/release-check.mjs')], { cwd: root, stdio: 'inherit' });
} catch {
  throw Error('RELEASE_CONSISTENCY: 发行回执或能力矩阵与当前源码不一致；先执行 pnpm release:receipt 并刷新验收矩阵，提交后用 --skip-build 重试');
}
const index = await ensureMarketIndex();
const files = [...await artifacts(), ...(index ? [index] : [])];
const required = new Set(productNames());
const productFiles = files.filter(file => required.has(file.name));
if (productFiles.length !== required.size) throw Error(`RELEASE_ARTIFACT: 需要 ${required.size} 个发行产物，实际 ${productFiles.length}`);
const sums = await fs.readFile(path.join(root, 'dist', `quallens-${version}`, 'SHA256SUMS'), 'utf8');
for (const file of productFiles)
  if (!sums.includes(`${file.sha256}  ${file.name}`)) throw Error(`RELEASE_CHECKSUM: ${file.name} 与 SHA256SUMS 不一致`);

const known = await tags();
const existingTag = known.find(item => item.name === tag);
if (existingTag) {
  if (existingTag.sha && commit !== 'unknown' && existingTag.sha !== commit)
    throw Error(`RELEASE_TAG_MISMATCH: ${tag} 指向 ${existingTag.sha}，当前提交 ${commit}；请先确认标签或使用 --tag`);
  console.log(`标签已存在：${tag}`);
} else {
  await api(`/api/v5/repos/${encodeURIComponent(target.owner)}/${encodeURIComponent(target.repo)}/tags`, {
    method: 'POST',
    body: { refs: ref, tag_name: tag, tag_message: `QualLens 质镜 ${version} 发行` }
  });
  console.log(`标签已创建：${tag}`);
}

const description = await body();
const status = version.includes('-') ? 'pre' : 'latest';
const existing = await release();
if (!existing) {
  await api(`/api/v5/repos/${encodeURIComponent(target.owner)}/${encodeURIComponent(target.repo)}/releases`, {
    method: 'POST',
    body: { tag_name: tag, name: `QualLens ${version}`, body: description, target_commitish: ref, release_status: status }
  });
  console.log(`Release 已创建：${tag}`);
} else {
  await api(`/api/v5/repos/${encodeURIComponent(target.owner)}/${encodeURIComponent(target.repo)}/releases/${encodeURIComponent(tag)}`, {
    method: 'PATCH',
    body: { name: `QualLens ${version}`, body: description, release_status: status }
  });
  console.log(`Release 已更新：${tag}`);
}

const current = await release();
const uploaded = new Set((current?.assets ?? []).map(asset => asset?.name).filter(name => typeof name === 'string'));
for (const file of files) {
  if (uploaded.has(file.name)) {
    console.log(`附件已存在，跳过：${file.name}`);
    continue;
  }
  const upload = await api(`/api/v5/repos/${encodeURIComponent(target.owner)}/${encodeURIComponent(target.repo)}` +
    `/releases/${encodeURIComponent(tag)}/upload_url`, { query: { file_name: file.name } });
  if (!upload?.url || typeof upload.url !== 'string') throw Error(`RELEASE_UPLOAD_URL: ${file.name}`);
  const response = await fetch(upload.url, {
    method: 'PUT',
    // The presigned URL can bind Content-Type to the value from AtomGit.
    headers: upload.headers,
    body: await fs.readFile(file.file)
  });
  if (!response.ok) throw Error(`RELEASE_UPLOAD: ${file.name} 返回 ${response.status}`);
  console.log(`附件已上传：${file.name}`);
}

const verified = await release();
const names = new Set((verified?.assets ?? []).map(asset => asset?.name));
const missing = files.map(file => file.name).filter(name => !names.has(name));
if (missing.length) throw Error(`RELEASE_VERIFY: 附件列表缺少 ${missing.join(', ')}`);
if (!flag('no-publish')) {
  const publishArgs = [path.join(root, 'scripts/publish-dist.mjs'), '--apply'];
  const publishTargets = value('publish-targets');
  if (publishTargets) publishArgs.push('--targets', publishTargets);
  try {
    execFileSync(process.execPath, publishArgs, { cwd: root, stdio: 'inherit' });
  } catch {
    throw Error('RELEASE_PUBLISH: AtomGit Release 已上传，但平台发布未完成；修复凭据或平台问题后执行 pnpm publish:dist --apply 重试（已发布版本会跳过）');
  }
}
console.log(JSON.stringify({ status: 'completed', tag, publish: flag('no-publish') ? 'skipped' : 'completed',
  release: verified?.html_url ?? `https://atomgit.com/${target.owner}/${target.repo}/releases/tag/${tag}`,
  assets: files.map(file => ({ name: file.name, sha256: file.sha256 })) }, null, 2));
