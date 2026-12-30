import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readZipEntries } from './zip-archive.mjs';
import { buildMarketIndex, validateMarketIndex, DSH_PLUGIN_NAME } from './dsh-market-index.mjs';
import { applyStableDshIndex, marketplaceVersionState, verifiedNpmIntegrity } from './publish-channel-state.mjs';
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
  console.log(`用法：pnpm publish:dist [--apply] [--targets npm,ohpm,ide,dsh-index]

默认只输出发布计划，不访问或修改任何平台。
--apply 需要真实 TTY 及 release:all --prepare 生成的当前候选回执；按目标依次发布：
  npm       @quallens/cli 与 @quallens/dsh-plugin 发布到 npm
  dsh-index 核对公开 npm 版本与完整性后，把随包索引同步到 docs
  ohpm      @quallens/debug-kit 发布到 ohpm 中心仓
  ide       DevEco/IntelliJ 插件 ZIP 发布到插件市场（JetBrains Marketplace 协议）

可选参数：
  --npm-registry <url>       默认 https://registry.npmjs.org/
  --ohpm-registry <url>      默认 https://ohpm.openharmony.cn/ohpm
  --ohpm-bin <path>          默认从 OHPM_BIN、DEVECO_HOME 或 DevEco Studio 安装目录发现
  --marketplace-url <url>    默认 https://plugins.jetbrains.com
  --plugin-id <id>           插件市场数字 ID；首次发布需先在市场手动创建
  --channel <name>           插件市场渠道，默认 Stable
  --otp <code>               npm 双因素验证码（也可用 NPM_OTP）
  --no-update-index          不写入 docs/dsh-market-index.json
  --fail-on-existing         目标版本已存在时失败，而不是跳过

凭据：
  npm 优先使用 QUALLENS_NPM_TOKEN/NPM_TOKEN，否则使用本机 npm 登录态；ohpm 使用本机 ohpm 配置。
  QUALLENS_IDE_MARKET_TOKEN 或 JETBRAINS_MARKETPLACE_TOKEN：插件市场永久令牌。
  QUALLENS_IDE_PLUGIN_ID、QUALLENS_IDE_CHANNEL、QUALLENS_IDE_MARKET_URL：插件市场身份。
  QUALLENS_NPM_REGISTRY、QUALLENS_OHPM_REGISTRY：注册表覆盖。
  以上变量也可写在仓库根 .constant（已忽略，不提交）；同名环境变量优先。`);
  process.exit(0);
}

const apply = flag('apply');
if (apply && !process.stdin.isTTY) throw Error('PUBLISH_TTY: --apply 需要真实终端确认');
const meta = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
const version = meta.version;
if (releaseScope(version).stage === 'candidate') throw Error('RELEASE_RC_CHANNEL: 候选仅使用三个托管平台的预发行附件');
const preparation = apply ? assertPreparedRelease(root, version) : undefined;
const local = loadLocalConfig(root);
const setting = name => local.get(name);
const names = {
  ide: `quallens-deveco-plugin-${version}.zip`,
  har: `quallens-debug-kit-${version}.har`,
  cli: `quallens-cli-${version}.tgz`,
  dsh: `quallens-dsh-plugin-${version}.tgz`
};
const directory = path.join(root, 'dist', `quallens-${version}`);
const publicNpmRegistry = 'https://registry.npmjs.org/';
const npmRegistry = first(value('npm-registry'), setting('QUALLENS_NPM_REGISTRY'), publicNpmRegistry)
  .replace(/\/?$/, '/');
const ohpmRegistry = first(value('ohpm-registry'), setting('QUALLENS_OHPM_REGISTRY'), 'https://ohpm.openharmony.cn/ohpm')
  .replace(/\/$/, '');
const marketplaceUrl = first(value('marketplace-url'), setting('QUALLENS_IDE_MARKET_URL'), 'https://plugins.jetbrains.com')
  .replace(/\/$/, '');
const marketplaceToken = first(setting('QUALLENS_IDE_MARKET_TOKEN'), setting('JETBRAINS_MARKETPLACE_TOKEN'));
const pluginId = first(value('plugin-id'), setting('QUALLENS_IDE_PLUGIN_ID'));
const channel = first(value('channel'), setting('QUALLENS_IDE_CHANNEL'));
const pluginXmlId = 'io.quallens.arkui.quality';
const otp = first(value('otp'), setting('NPM_OTP'));
const npmToken = first(setting('QUALLENS_NPM_TOKEN'), setting('NPM_TOKEN'));
const targets = [...new Set(first(value('targets'), setting('QUALLENS_PUBLISH_TARGETS'), 'npm,ohpm,ide,dsh-index')
  .split(',').map(item => item.trim()).filter(Boolean))];
const knownTargets = new Set(['npm', 'ohpm', 'ide', 'dsh-index']);
for (const target of targets) if (!knownTargets.has(target)) throw Error(`PUBLISH_TARGET: ${target}`);
const updateIndex = !flag('no-update-index');
const failOnExisting = flag('fail-on-existing');

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const npmIntegrity = bytes => `sha512-${createHash('sha512').update(bytes).digest('base64')}`;
const secrets = [marketplaceToken, npmToken, setting('OHPM_PUBLISH_ID')]
  .filter(value => typeof value === 'string' && value.length >= 6);
function sanitize(message, limit = 1200) {
  let text = String(message);
  for (const secret of secrets) text = text.split(secret).join('[redacted]');
  return text.replace(/perm:[A-Za-z0-9]+/g, 'perm:[redacted]')
    .replace(/access_token=[^&\s"']+/g, 'access_token=[redacted]').slice(0, limit);
}
/** Keep the actionable tail of a child process failure instead of a long archive listing. */
function errorSummary(error) {
  const text = sanitize(`${error.stdout ?? ''}${error.stderr ?? ''}${error.message ?? ''}`.trim(), 20000);
  const lines = text.split(/\r?\n/u).map(line => line.trim()).filter(Boolean);
  const important = lines.filter(line => /error|failed|caused|invalid|unauthorized|forbidden|not found|EOTP|publish|verify/iu.test(line));
  return [...new Set([...important.slice(-10), ...lines.slice(-5)])].join('\n').slice(0, 1800);
}
function npmCommand() {
  return process.platform === 'win32' ? 'npm.cmd' : 'npm';
}
function run(command, commandArgs, options = {}) {
  return execFileSync(command, commandArgs, {
    cwd: root, encoding: 'utf8', timeout: 120000, maxBuffer: 32 * 1024 * 1024,
    ...options, stdio: options.stdio ?? ['ignore', 'pipe', 'pipe']
  });
}
function output(error) {
  return sanitize(`${error.stdout ?? ''}${error.stderr ?? ''}${error.message ?? ''}`.trim());
}
function tarJson(bytes, member) {
  return JSON.parse(execFileSync('tar', ['-xOzf', '-', member], {
    input: bytes, maxBuffer: 16 * 1024 * 1024, windowsHide: true
  }).toString('utf8'));
}
function tarEntries(bytes) {
  return execFileSync('tar', ['-tzf', '-'], { input: bytes, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 })
    .trim().split('\n').filter(Boolean);
}

const artifacts = {};
for (const [id, name] of Object.entries(names)) {
  const file = path.join(directory, name);
  let stat;
  try { stat = fsSync.lstatSync(file); } catch { throw Error(`PUBLISH_ARTIFACT: 缺少 ${name}，请先执行 pnpm build:dist`); }
  if (!stat.isFile() || stat.isSymbolicLink()) throw Error(`PUBLISH_ARTIFACT: ${name} 不是普通文件`);
  const bytes = await fs.readFile(file);
  artifacts[id] = { name, file, bytes, bytesLength: bytes.length, sha256: hash(bytes) };
}
try {
  const sums = await fs.readFile(path.join(directory, 'SHA256SUMS'), 'utf8');
  for (const artifact of Object.values(artifacts))
    if (!sums.includes(`${artifact.sha256}  ${artifact.name}`)) throw Error(`PUBLISH_SUMS: ${artifact.name} 与 SHA256SUMS 不一致`);
  const checksums = JSON.parse(await fs.readFile(path.join(directory, 'checksums.json'), 'utf8'));
  if (checksums.version !== version) throw Error('PUBLISH_CHECKSUMS: version');
  for (const artifact of Object.values(artifacts)) {
    const record = checksums.files?.[artifact.name];
    if (!record || record.sha256 !== artifact.sha256 || record.bytes !== artifact.bytesLength)
      throw Error(`PUBLISH_CHECKSUMS: ${artifact.name}`);
  }
} catch (error) {
  if (error instanceof Error && error.message.startsWith('PUBLISH_')) throw error;
  throw Error(`PUBLISH_CHECKSUMS: ${output(error)}`);
}

// Artifact internals must describe the same version and be publishable.
try {
  const outer = readZipEntries(artifacts.ide.bytes);
  const jar = outer.find(entry => entry.name.endsWith('.jar'));
  const descriptor = jar && readZipEntries(jar.data).find(entry => entry.name === 'META-INF/plugin.xml');
  const xml = descriptor?.data.toString('utf8') ?? '';
  if (!xml.includes(`<id>${pluginXmlId}</id>`) || !xml.includes(`<version>${version}</version>`))
    throw Error('PUBLISH_IDENTITY: IDE 插件');
} catch (error) {
  throw Error(`PUBLISH_IDENTITY: IDE 插件（${output(error)}）`);
}
const harPackage = tarJson(artifacts.har.bytes, 'package/oh-package.json5');
if (harPackage.name !== '@quallens/debug-kit' || harPackage.version !== version)
  throw Error('PUBLISH_IDENTITY: Debug Kit HAR');
const cliPackage = tarJson(artifacts.cli.bytes, 'package/package.json');
if (cliPackage.name !== '@quallens/cli' || cliPackage.version !== version) throw Error('PUBLISH_IDENTITY: CLI');
if (cliPackage.private === true) throw Error('PUBLISH_IDENTITY: CLI package.json 仍为 private');
const dshPackage = tarJson(artifacts.dsh.bytes, 'package/package.json');
if (dshPackage.name !== '@quallens/dsh-plugin' || dshPackage.version !== version) throw Error('PUBLISH_IDENTITY: DSH');
if (dshPackage.private === true) throw Error('PUBLISH_IDENTITY: DSH package.json 仍为 private');
if (!dshPackage.dsh?.bundle?.patch) throw Error('PUBLISH_IDENTITY: DSH 缺少 dsh.bundle.patch');
const dshEntries = tarEntries(artifacts.dsh.bytes);
for (const required of ['package/cordis.patch.yml', 'package/lib/index.js', 'package/lib/client.js',
  'package/runtime/quallens.mjs', 'package/runtime/manifest.json', 'package/skills/quallens-harmonyos/SKILL.md'])
  if (!dshEntries.includes(required)) throw Error(`PUBLISH_IDENTITY: DSH 缺少 ${required}`);

const dshSourcePackage = JSON.parse(await fs.readFile(path.join(root, 'packages/dsh-plugin/package.json'), 'utf8'));
const index = validateMarketIndex(buildMarketIndex({ version, packageJson: dshSourcePackage, root }));
const indexFile = path.join(directory, 'dsh-market-index.json');
const stableIndexFile = path.join(root, 'docs', 'dsh-market-index.json');
const repository = String(dshSourcePackage.repository?.url ?? '').replace(/\.git$/u, '');
const indexUrl = `${repository}/raw/master/docs/dsh-market-index.json`;

function ohpmCommand() {
  const home = first(process.env.DEVECO_HOME, setting('DEVECO_HOME'));
  const candidates = [
    value('ohpm-bin'), setting('OHPM_BIN'),
    home && path.join(home, 'tools', 'ohpm', 'bin', 'ohpm'),
    home && path.join(home, 'tools', 'ohpm', 'bin', 'ohpm.bat'),
    '/Applications/DevEco-Studio.app/Contents/tools/ohpm/bin/ohpm',
    process.platform === 'win32' ? 'ohpm.bat' : 'ohpm'
  ].filter(Boolean);
  for (const candidate of candidates) {
    if (candidate === 'ohpm' || candidate === 'ohpm.bat') {
      try { run(candidate, ['--version'], { timeout: 15000 }); return candidate; } catch { continue; }
    }
    if (fsSync.existsSync(candidate)) return candidate;
  }
  throw Error('PUBLISH_OHPM: 未找到 ohpm；请安装 DevEco Studio 或设置 OHPM_BIN');
}
/** A temporary user npmrc when QUALLENS_NPM_TOKEN/NPM_TOKEN is provided. */
function npmAuthEnv() {
  if (!npmToken) return { env: process.env, cleanup: () => {} };
  const url = new URL(npmRegistry);
  const pathname = url.pathname.endsWith('/') ? url.pathname : `${url.pathname}/`;
  const directory = fsSync.mkdtempSync(path.join(os.tmpdir(), 'quallens-npmrc-'));
  const file = path.join(directory, '.npmrc');
  fsSync.writeFileSync(file, `//${url.host}${pathname}:_authToken=${npmToken}\n`, { mode: 0o600 });
  return {
    env: { ...process.env, npm_config_userconfig: file },
    cleanup: () => fsSync.rmSync(directory, { recursive: true, force: true })
  };
}
function npmView(name, field, env = process.env) {
  try {
    const text = run(npmCommand(), ['view', `${name}@${version}`, field, '--json', '--registry', npmRegistry],
      { timeout: 60000, env }).trim();
    return text ? JSON.parse(text) : null;
  } catch (error) {
    const detail = output(error);
    if (/E404|404 Not Found|is not in this registry|not found/iu.test(detail)) return null;
    throw Error(`PUBLISH_NPM_VIEW: ${detail}`);
  }
}
async function readPublicNpm(name, version) {
  // 稳定索引的 npm 源不带 registry；用匿名官方源核对安装者实际可见的版本。
  const response = await fetch(`${publicNpmRegistry}${encodeURIComponent(name)}/${encodeURIComponent(version)}`, {
    headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(20000)
  });
  if (response.status === 404) return null;
  if (!response.ok) throw Error(`PUBLISH_NPM_PUBLIC: ${response.status}`);
  return response.json();
}
async function waitFor(check, attempts = 6, delay = 2000) {
  for (let attempt = 0; attempt < attempts; attempt++) {
    const result = await check();
    if (result) return result;
    if (attempt < attempts - 1) await new Promise(resolve => setTimeout(resolve, delay));
  }
  return null;
}
function stripAnsi(text) {
  return String(text).replace(/\u001B\[[0-9;]*[A-Za-z]/g, '');
}
function ohpmHasVersion(command) {
  try {
    run(command, ['info', `@quallens/debug-kit@${version}`, '--registry', ohpmRegistry, '--log_level', 'error'],
      { timeout: 60000 });
    return true;
  } catch (error) {
    const detail = stripAnsi(output(error));
    if (/NOTFOUND|not found|00617101/iu.test(detail)) return false;
    throw Error(`PUBLISH_OHPM_VIEW: ${detail}`);
  }
}
async function marketplaceList() {
  const query = new URLSearchParams({ pluginId: pluginXmlId });
  if (channel && channel.toLowerCase() !== 'stable') query.set('channel', channel);
  const response = await fetch(`${marketplaceUrl}/plugins/list?${query}`, {
    headers: { Accept: 'application/xml, text/xml' }, signal: AbortSignal.timeout(20000)
  });
  if (response.status === 404) return null;
  if (!response.ok) throw Error(`PUBLISH_IDE_LIST: ${response.status}`);
  return response.text();
}
async function marketplaceSubmitted() {
  if (pluginId && marketplaceToken) {
    try {
      const response = await fetch(`${marketplaceUrl}/api/plugins/${encodeURIComponent(pluginId)}/updateVersions`, {
        headers: { Authorization: `Bearer ${marketplaceToken}`, Accept: 'application/json' },
        signal: AbortSignal.timeout(20000)
      });
      if (response.ok) {
        return await response.json();
      }
    } catch { /* 已优先读公开列表；后台接口不可用时没有待审证据。 */ }
  }
}
const ideState = (submitted = false, existingList) => marketplaceVersionState({ version,
  readPublic: () => existingList === undefined ? marketplaceList() : Promise.resolve(existingList),
  readSubmitted: submitted ? marketplaceSubmitted : undefined });
function npmMetadata(name, file) {
  return { name, version, registry: npmRegistry, file: path.relative(root, file) };
}
const plan = {
  mode: apply ? 'apply' : 'dry-run',
  version,
  directory: path.relative(root, directory),
  artifacts: Object.fromEntries(Object.entries(artifacts).map(([id, artifact]) =>
    [id, { name: artifact.name, bytes: artifact.bytesLength, sha256: artifact.sha256 }])),
  publisher: {
    npm: { registry: npmRegistry, packages: [npmMetadata('@quallens/cli', artifacts.cli.file),
      npmMetadata('@quallens/dsh-plugin', artifacts.dsh.file)], otp: !!otp,
      auth: npmToken ? 'token' : 'local-npmrc' },
    ohpm: { registry: ohpmRegistry, package: '@quallens/debug-kit', file: path.relative(root, artifacts.har.file) },
    ide: { marketplace: marketplaceUrl, pluginId: pluginId || pluginXmlId, xmlId: pluginXmlId,
      channel: channel || 'Stable', token: !!marketplaceToken },
    'dsh-index': { file: path.relative(root, indexFile), stable: updateIndex ? path.relative(root, stableIndexFile) : null,
      url: indexUrl, plugins: index.plugins.map(plugin => plugin.name) }
  },
  localConfig: { file: path.relative(root, local.file), present: fsSync.existsSync(local.file) }
};

if (!apply) {
  console.log(JSON.stringify({ ...plan, note: 'dry-run：未访问或修改任何平台；使用 --apply 执行发布' }, null, 2));
  process.exit(0);
}

const receipt = {
  schemaVersion: 'quallens.publish/1',
  version,
  startedAt: new Date().toISOString(),
  mode: 'apply',
  registry: { npm: npmRegistry, ohpm: ohpmRegistry, marketplace: marketplaceUrl },
  artifacts: plan.artifacts,
  targets: {}
};
const failures = [];
async function target(name, execute) {
  try {
    receipt.targets[name] = await execute();
    console.log(`分发结果 ${name}：${JSON.stringify(receipt.targets[name])}`);
  } catch (error) {
    const message = errorSummary(error);
    receipt.targets[name] = { status: 'failed', error: message };
    failures.push(`${name}: ${message}`);
    console.error(`发布失败 ${name}：${message}`);
  }
}

if (targets.includes('npm')) await target('npm', async () => {
  const results = [];
  const auth = npmAuthEnv();
  try {
    for (const [name, artifact] of [['@quallens/cli', artifacts.cli], [DSH_PLUGIN_NAME, artifacts.dsh]]) {
      const expected = npmIntegrity(artifact.bytes);
      const existing = npmView(name, 'version', auth.env);
      if (existing === version) {
        if (failOnExisting) throw Error(`PUBLISH_NPM_EXISTS: ${name}@${version}`);
        const integrity = verifiedNpmIntegrity(name, npmView(name, 'dist.integrity', auth.env), expected);
        results.push({ name, version, status: 'skipped-existing', integrity });
        continue;
      }
      const npmArgs = ['publish', artifact.file, '--access', 'public', '--registry', npmRegistry,
        '--ignore-scripts', '--loglevel', 'error'];
      if (otp) npmArgs.push(`--otp=${otp}`);
      try {
        run(npmCommand(), npmArgs, { stdio: ['ignore', 'pipe', 'pipe'], timeout: 300000, env: auth.env });
      } catch (error) {
        const detail = output(error);
        if (/previously staged version/iu.test(detail)) {
          results.push({ name, version, status: 'staged-pending-approval', reason: detail.slice(0, 400) });
          continue;
        }
        if (!failOnExisting && /\bE409\b/u.test(detail) && npmView(name, 'version', auth.env) === version) {
          const integrity = verifiedNpmIntegrity(name, npmView(name, 'dist.integrity', auth.env), expected);
          results.push({ name, version, status: 'skipped-existing', integrity });
          continue;
        }
        throw error;
      }
      const visible = await waitFor(() => npmView(name, 'version', auth.env) === version);
      if (!visible) {
        results.push({ name, version, status: 'submitted-pending-approval',
          reason: 'publish 命令成功，但 npm registry 尚未返回该版本；可能在 staged 审批或传播中' });
        continue;
      }
      const integrity = verifiedNpmIntegrity(name, npmView(name, 'dist.integrity', auth.env), expected);
      results.push({ name, version, status: 'published', integrity });
    }
  } finally { auth.cleanup(); }
  return { status: results.every(item => ['published', 'skipped-existing'].includes(item.status)) ? 'verified-in-registry' : 'submitted',
    registry: npmRegistry, packages: results };
});

if (targets.includes('dsh-index')) await target('dsh-index', async () => {
  const frozen = await fs.readFile(indexFile);
  if (hash(frozen) !== preparation.candidate.files[`dist/quallens-${version}/dsh-market-index.json`])
    throw Error('RELEASE_PREPARATION_STALE');
  const frozenIndex = validateMarketIndex(JSON.parse(frozen.toString('utf8')));
  if (frozenIndex.plugins[0].versions[0].version !== version) throw Error('PUBLISH_IDENTITY: DSH 市场索引');
  const state = await applyStableDshIndex({ name: DSH_PLUGIN_NAME, version, integrity: npmIntegrity(artifacts.dsh.bytes),
    frozen, update: updateIndex, readPublic: readPublicNpm, write: bytes => fs.writeFile(stableIndexFile, bytes) });
  return { ...state, file: path.relative(root, indexFile),
    stable: state.status === 'written' ? path.relative(root, stableIndexFile) : null, url: indexUrl, version };
});

if (targets.includes('ohpm')) await target('ohpm', async () => {
  const command = ohpmCommand();
  if (ohpmHasVersion(command)) {
    if (failOnExisting) throw Error(`PUBLISH_OHPM_EXISTS: @quallens/debug-kit@${version}`);
    return { status: 'skipped-existing', registry: ohpmRegistry, package: '@quallens/debug-kit', version };
  }
  const ohpmArgs = ['publish', artifacts.har.file, '--publish_registry', ohpmRegistry, '--log_level', 'error'];
  const publishId = setting('OHPM_PUBLISH_ID');
  const keyPath = setting('OHPM_KEY_PATH');
  if (publishId) ohpmArgs.push('--publish_id', publishId);
  if (keyPath) ohpmArgs.push('--key_path', keyPath);
  run(command, ohpmArgs, { stdio: ['ignore', 'pipe', 'pipe'], timeout: 300000 });
  const visible = await waitFor(async () => ohpmHasVersion(command));
  if (!visible) return { status: 'submitted-pending-review', registry: ohpmRegistry,
    package: '@quallens/debug-kit', version,
    reason: 'publish 命令成功，但中心仓尚未返回该版本；OHPM 通常有审核/索引延迟' };
  return { status: 'published', registry: ohpmRegistry, package: '@quallens/debug-kit', version };
});

if (targets.includes('ide')) await target('ide', async () => {
  if (!marketplaceToken) throw Error('PUBLISH_IDE_TOKEN: 需要 QUALLENS_IDE_MARKET_TOKEN 或 JETBRAINS_MARKETPLACE_TOKEN');
  const identifier = pluginId || pluginXmlId;
  const list = await marketplaceList();
  const existing = await ideState(true, list);
  if (existing !== 'missing') {
    if (failOnExisting) throw Error(`PUBLISH_IDE_EXISTS: ${version}`);
    return { status: existing === 'public' ? 'skipped-existing' : 'submitted-not-public',
      marketplace: marketplaceUrl, pluginId: identifier, version };
  }
  if (list === null && !pluginId)
    throw Error('PUBLISH_IDE_FIRST: 插件市场尚无该插件；请先在插件市场手动上传首个版本，再把数字 ID 设为 QUALLENS_IDE_PLUGIN_ID');
  const form = new FormData();
  form.append(pluginId ? 'pluginId' : 'xmlId', identifier);
  if (channel) form.append('channel', channel);
  form.append('file', new Blob([artifacts.ide.bytes], { type: 'application/zip' }), artifacts.ide.name);
  const response = await fetch(`${marketplaceUrl}/api/updates/upload`, {
    method: 'POST', headers: { Authorization: `Bearer ${marketplaceToken}` }, body: form,
    signal: AbortSignal.timeout(300000)
  });
  const text = await response.text();
  if (!response.ok) {
    if (/already exists|duplicate|version.+exist/iu.test(text)) {
      const state = await ideState(true);
      if (state !== 'missing') return { status: state === 'public' ? 'skipped-existing' : 'submitted-not-public',
        marketplace: marketplaceUrl, pluginId: identifier, version };
    }
    throw Error(`PUBLISH_IDE_UPLOAD: ${response.status} ${sanitize(text)}`);
  }
  const visible = await waitFor(async () => (await ideState()) === 'public', 3, 3000);
  return { status: visible ? 'published' : 'submitted-not-public', marketplace: marketplaceUrl,
    pluginId: identifier, version, response: sanitize(text, 400) };
});

receipt.completedAt = new Date().toISOString();
const awaitingVisibility = Object.values(receipt.targets).some(item => /^(?:submitted|staged|pending-public)/u.test(item.status));
receipt.status = failures.length ? 'failed' : awaitingVisibility ? 'pending-publication' : 'completed';
receipt.failures = failures;
const receiptFile = path.join(directory, 'publish-receipt.json');
await fs.writeFile(receiptFile, JSON.stringify(receipt, null, 2) + '\n');
console.log(JSON.stringify({ status: receipt.status, version, receipt: path.relative(root, receiptFile),
  targets: receipt.targets, failures }, null, 2));
if (failures.length) throw Error(`PUBLISH_FAILED: ${failures.join('; ')}`);
