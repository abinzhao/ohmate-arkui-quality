import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { productIdentity, readLocal, sha256 } from './acceptance-status.mjs';
import { readZipEntries } from './zip-archive.mjs';
import { releasePerformance } from './release-performance.mjs';

// One gate for the release identity chain: version sources, dist artifacts,
// the committed distribution receipt and the acceptance matrix all have to
// describe the same source tree. `--write-receipt` only rewrites the receipt;
// the full check additionally requires a current P4 proof and matrix.
const root = path.resolve(import.meta.dirname, '..');
const args = process.argv.slice(2);
const writeReceipt = args.includes('--write-receipt');
const json = args.includes('--json');
const reviewAt = args.indexOf('--review-record');
const reviewFile = reviewAt < 0 ? undefined : args[reviewAt + 1];
if (reviewAt >= 0 && (!reviewFile?.trim() || reviewFile.startsWith('--') || writeReceipt ||
    args.lastIndexOf('--review-record') !== reviewAt)) throw Error('RELEASE_ARGUMENT: --review-record 需要一个复核记录路径，仅用于发行检查');
const errors = [];
const check = (condition, code) => { if (!condition) errors.push(code); };
const text = value => typeof value === 'string' && !!value.trim();
const validHash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const readJson = relative => JSON.parse(readLocal(root, relative, 16 * 1024 * 1024).toString('utf8'));
const hashBytes = bytes => createHash('sha256').update(bytes).digest('hex');

const meta = readJson('package.json');
const version = meta.version;
check(/^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?$/.test(version), 'VERSION_FORMAT');
const names = {
  plugin: `quallens-deveco-plugin-${version}.zip`,
  har: `quallens-debug-kit-${version}.har`,
  cli: `quallens-cli-${version}.tgz`,
  dsh: `quallens-dsh-plugin-${version}.tgz`
};

// Version sources that participate in the shipped identity.
for (const relative of fs.readdirSync(path.join(root, 'packages'))
  .map(name => `packages/${name}/package.json`)
  .filter(relative => fs.existsSync(path.join(root, relative)))) {
  check(readJson(relative).version === version, `VERSION_MISMATCH:${relative}`);
}
const gradle = readLocal(root, 'adapters/deveco/build.gradle.kts').toString('utf8');
check(new RegExp(`^version = "${version.replaceAll('.', '\\.')}"$`, 'm').test(gradle), 'VERSION_MISMATCH:adapters/deveco/build.gradle.kts');
const pluginXml = readLocal(root, 'adapters/deveco/src/main/resources/META-INF/plugin.xml').toString('utf8');
check(pluginXml.includes(`<version>${version}</version>`), 'VERSION_MISMATCH:adapters/deveco/src/main/resources/META-INF/plugin.xml');
const contracts = readLocal(root, 'packages/contracts/src/index.ts').toString('utf8');
check(contracts.includes(`export const CORE_VERSION = '${version}';`), 'VERSION_MISMATCH:packages/contracts/src/index.ts');
check(readJson('packages/QualLensDebugKit/debugkit/oh-package.json5').version === version, 'VERSION_MISMATCH:debugkit/oh-package.json5');
check(readJson('packages/QualLensDebugKit/entry/oh-package.json5').version === version, 'VERSION_MISMATCH:entry/oh-package.json5');
check(readJson('packages/QualLensDebugKit/AppScope/app.json5').app.versionName === version, 'VERSION_MISMATCH:AppScope/app.json5');
const sbom = readJson('sbom.json');
check(sbom?.metadata?.component?.version === version, 'VERSION_MISMATCH:sbom.json');
check((sbom?.metadata?.properties ?? []).some(item => item.name === 'quallens:artifacts' &&
  item.value === `dist/quallens-${version}/SHA256SUMS`), 'VERSION_MISMATCH:sbom.json#artifacts');
const facts = readLocal(root, 'docs/_generated/facts.md').toString('utf8');
check(new RegExp(`^\\| 产品版本 \\| ${version.replaceAll('.', '\\.')} \\|`, 'm').test(facts), 'VERSION_MISMATCH:docs/_generated/facts.md');
for (const relative of ['README.md', 'README.en.md']) {
  const readme = readLocal(root, relative).toString('utf8');
  check(readme.includes(`label=version&message=${version}&`) || readme.includes(`version-${version}-`),
    `VERSION_MISMATCH:${relative}`);
}
// Product sources must not keep a stale 0.2.x literal; dependency metadata is excluded.
const walk = (relative, found = []) => {
  const directory = path.join(root, relative);
  if (!fs.existsSync(directory)) return found;
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const child = path.join(relative, entry.name);
    if (entry.isDirectory()) {
      if (!['node_modules', 'build', '.preview'].includes(entry.name)) walk(child, found);
    } else if (/\.(ts|ets|kt|json|json5|txt)$/.test(entry.name)) found.push(child.split(path.sep).join('/'));
  }
  return found;
};
const productRoots = ['packages/core/src', 'packages/cli/src', 'packages/agent-runtime/src', 'packages/toolchain/src',
  'packages/contracts/src', 'packages/dsh-plugin/src', 'packages/hvigor-plugin/src', 'adapters/deveco/src',
  'packages/QualLensDebugKit/debugkit/src'];
for (const relative of productRoots.flatMap(item => walk(item))) {
  // 该文件声明 DSH 支持的 CLI 版本窗口（最小值 0.2.0），不是产品版本字面量。
  if (relative === 'packages/toolchain/src/deveco-packages.json' ||
      relative === 'packages/dsh-plugin/src/version.ts') continue;
  for (const match of readLocal(root, relative).toString('utf8').matchAll(/\b0\.2\.\d+\b/g))
    if (match[0] !== version) errors.push(`VERSION_LITERAL:${relative}:${match[0]}`);
}

// Distribution directory and its own checksums.
const directory = path.join(root, 'dist', `quallens-${version}`);
const artifactBytes = {};
for (const [id, name] of Object.entries(names)) {
  const file = path.join(directory, name);
  try {
    const stat = fs.lstatSync(file);
    check(stat.isFile() && !stat.isSymbolicLink(), `DIST_FILE:${name}`);
    artifactBytes[id] = stat.isFile() ? fs.readFileSync(file) : undefined;
  } catch {
    errors.push(`DIST_MISSING:${name}`);
  }
}
let checksums;
try { checksums = JSON.parse(fs.readFileSync(path.join(directory, 'checksums.json'), 'utf8')); }
catch { errors.push('DIST_CHECKSUMS_MISSING'); }
if (checksums) {
  check(checksums.version === version, 'DIST_CHECKSUMS_VERSION');
  for (const [id, name] of Object.entries(names)) {
    const record = checksums.files?.[name];
    const bytes = artifactBytes[id];
    check(!!record && !!bytes && record.sha256 === hashBytes(bytes) && record.bytes === bytes.length,
      `DIST_CHECKSUM_MISMATCH:${name}`);
  }
}
try {
  const sums = fs.readFileSync(path.join(directory, 'SHA256SUMS'), 'utf8');
  for (const [id, name] of Object.entries(names)) {
    const bytes = artifactBytes[id];
    check(!!bytes && sums.includes(`${hashBytes(bytes)}  ${name}`), `DIST_SUMS_MISMATCH:${name}`);
  }
} catch { errors.push('DIST_SUMS_MISSING'); }

// Artifact internals must agree with the same version.
if (artifactBytes.plugin) {
  try {
    const outer = readZipEntries(artifactBytes.plugin);
    const jar = outer.find(entry => entry.name.endsWith('.jar'));
    check(!!jar, 'DIST_PLUGIN_JAR');
    if (jar) {
      const descriptor = readZipEntries(jar.data).find(entry => entry.name === 'META-INF/plugin.xml');
      check(!!descriptor, 'DIST_PLUGIN_DESCRIPTOR');
      if (descriptor) {
        const xml = descriptor.data.toString('utf8');
        check(xml.includes('<id>io.quallens.arkui.quality</id>'), 'DIST_PLUGIN_ID');
        check(xml.includes(`<version>${version}</version>`), 'DIST_PLUGIN_VERSION');
      }
    }
  } catch { errors.push('DIST_PLUGIN_READ'); }
}
const tarMember = (bytes, member) => execFileSync('tar', ['-xOzf', '-', member], {
  input: bytes, maxBuffer: 16 * 1024 * 1024, windowsHide: true
});
const tarJson = (bytes, member) => JSON.parse(tarMember(bytes, member).toString('utf8'));
if (artifactBytes.har) {
  try {
    const har = tarJson(artifactBytes.har, 'package/oh-package.json5');
    check(har.name === '@quallens/debug-kit' && har.version === version, 'DIST_HAR_IDENTITY');
  } catch { errors.push('DIST_HAR_READ'); }
}
if (artifactBytes.cli) {
  try {
    const cli = tarJson(artifactBytes.cli, 'package/package.json');
    check(cli.name === '@quallens/cli' && cli.version === version, 'DIST_CLI_IDENTITY');
  } catch { errors.push('DIST_CLI_READ'); }
}
if (artifactBytes.dsh) {
  try {
    const dsh = tarJson(artifactBytes.dsh, 'package/package.json');
    check(dsh.name === '@quallens/dsh-plugin' && dsh.version === version, 'DIST_DSH_IDENTITY');
  } catch { errors.push('DIST_DSH_READ'); }
}

// Receipt: the committed record CI reads.
const source = productIdentity(root);
const artifacts = Object.entries(names)
  .filter(([id]) => artifactBytes[id])
  .map(([id, name]) => ({ id, name, sha256: hashBytes(artifactBytes[id]), bytes: artifactBytes[id].length }));
const receiptPath = 'docs/acceptance/DISTRIBUTION.json';
const candidate = {
  schemaVersion: 'quallens.distribution-source/2',
  version,
  productSource: source,
  builtAt: new Date().toISOString(),
  files: artifacts,
  boundary: 'Actual locally rebuilt release artifacts; the receipt binds the four default products to the current product source identity.'
};
let committed;
try { committed = readJson(receiptPath); } catch { errors.push('RECEIPT_MISSING'); }
if (writeReceipt) {
  if (errors.length === 0) {
    const existing = committed && committed.version === version &&
      committed.productSource?.sha256 === source.sha256 &&
      committed.productSource?.packaging?.sha256 === source.packaging.sha256 &&
      JSON.stringify(committed.files) === JSON.stringify(artifacts) ? committed : null;
    fs.writeFileSync(path.join(root, receiptPath), JSON.stringify({
      ...candidate,
      builtAt: existing?.builtAt ?? candidate.builtAt
    }, null, 2) + '\n');
    console.log(JSON.stringify({ status: 'written', path: receiptPath, version, productSource: source,
      artifacts: artifacts.map(({ id, name, sha256, bytes }) => ({ id, name, sha256, bytes })) }, null, 2));
    process.exit(0);
  }
} else if (committed) {
  check(committed.schemaVersion === 'quallens.distribution-source/2', 'RECEIPT_SCHEMA');
  check(committed.version === version, 'RECEIPT_VERSION');
  check(committed.productSource?.sha256 === source.sha256 && committed.productSource?.files === source.files, 'RECEIPT_SOURCE');
  check(committed.productSource?.packaging?.sha256 === source.packaging.sha256, 'RECEIPT_PACKAGING');
  check(text(committed.builtAt) && !Number.isNaN(Date.parse(committed.builtAt)), 'RECEIPT_TIME');
  check(text(committed.boundary), 'RECEIPT_BOUNDARY');
  check(Array.isArray(committed.files) && committed.files.length === artifacts.length, 'RECEIPT_FILES');
  for (const artifact of artifacts) {
    const record = (committed.files ?? []).find(item => item?.id === artifact.id);
    check(!!record && record.name === artifact.name && record.sha256 === artifact.sha256 && record.bytes === artifact.bytes,
      `RECEIPT_ARTIFACT:${artifact.id}`);
  }
}

// Full gate: P4 proof and capability matrix must describe the same source tree.
if (!writeReceipt) {
  const [major, minor] = version.split('.').map(Number);
  if (major > 0 || minor >= 8) {
    try {
      const expected = {version, sourceSha256: source.sha256, pluginSha256: hashBytes(artifactBytes.plugin),
        knowledgeSha256: hashBytes(tarMember(artifactBytes.cli, 'package/runtime/knowledge.json.gz')),
        hvigorSha256: hashBytes(tarMember(artifactBytes.cli, 'package/runtime/hvigor-plugin.cjs'))};
      const perf = releasePerformance(path.join(root, 'docs/internals', `iteration-${version}-release-performance.json`),
        path.join(root, 'scripts/performance-gate.mjs'), expected, process.stderr, { requireBothOrders: true });
      check(perf === 0, `REL01_PERFORMANCE:${perf}`);
    } catch { errors.push('REL01_PERFORMANCE:2'); }
  }
  try {
    const proof = readJson('docs/acceptance/P4.json');
    check(proof.productSource?.sha256 === source.sha256 && proof.productSource?.files === source.files, 'P4_SOURCE_STALE');
  } catch { errors.push('P4_MISSING'); }
  try {
    const matrix = readJson('docs/acceptance/capabilities.json');
    check(matrix.productSource?.sha256 === source.sha256 && matrix.productSource?.files === source.files, 'MATRIX_SOURCE_STALE');
    for (const artifact of matrix.artifacts ?? []) {
      try {
        const bytes = readLocal(root, artifact.path);
        check(sha256(bytes) === artifact.sha256, `MATRIX_ARTIFACT_STALE:${artifact.id}`);
      } catch { errors.push(`MATRIX_ARTIFACT_MISSING:${artifact.id}`); }
    }
  } catch { errors.push('MATRIX_MISSING'); }
  try {
    const status = execFileSync(process.execPath, [path.join(root, 'scripts/acceptance-status.mjs'),
      ...(reviewFile ? ['--record', path.resolve(reviewFile), '--require-current-document'] : [])], {
      cwd: root, encoding: 'utf8', timeout: 300000, maxBuffer: 8 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe']
    });
    // --json 时 stdout 只保留机器可读 JSON，诊断状态改走 stderr。
    if (status.trim()) (json ? process.stderr : process.stdout).write(status.trim() + '\n');
  } catch (error) {
    errors.push('ACCEPTANCE_STATUS_FAILED');
    const output = `${error.stdout ?? ''}${error.stderr ?? ''}`.trim();
    if (output) console.error(output);
  }
}

// Capability ledger: a release must describe the CLI actually installed. The
// probe report is optional for portable CI, so a missing or stale report is a
// recorded gap rather than a release-blocking error.
const gaps = [];
let installedCliVersion = null;
try {
  installedCliVersion = execFileSync(process.platform === 'win32' ? 'devecocli.cmd' : 'devecocli', ['--version'], {
    encoding: 'utf8', timeout: 10000, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true
  }).trim();
} catch { /* CLI unavailable on this host */ }
let probeReport = null;
try {
  probeReport = JSON.parse(fs.readFileSync(path.join(root, 'build/deveco-cli-probe.json'), 'utf8'));
} catch {
  gaps.push('CLI_PROBE_MISSING');
}
if (probeReport) {
  if (probeReport.schemaVersion !== 'quallens.deveco-cli-probe/1') gaps.push('CLI_PROBE_SCHEMA');
  if (installedCliVersion && probeReport.cli?.version !== installedCliVersion)
    gaps.push(`CLI_PROBE_STALE:${probeReport.cli?.version ?? 'unknown'}!=${installedCliVersion}`);
  if (!installedCliVersion) gaps.push('CLI_VERSION_UNVERIFIED');
  if (!probeReport.mcp?.available) gaps.push('CLI_PROBE_MCP_INCOMPLETE');
  for (const name of ['profiler', 'workflow', 'debug'])
    if (probeReport.commands?.[name]?.available === true) gaps.push(`CLI_PROBE_STABLE_ASSUMPTION:${name}`);
}

const result = {
  status: errors.length ? 'failed' : 'passed',
  version,
  productSource: source,
  artifacts: artifacts.map(({ id, name, sha256, bytes }) => ({ id, name, sha256, bytes })),
  gaps,
  errors: [...new Set(errors)]
};
if (json) console.log(JSON.stringify(result, null, 2));
else console.log(`release: ${result.status}\nversion: ${version}\nproduct-source: ${source.sha256} (${source.files} files)\n` +
  (result.errors.length ? result.errors.join('\n') : `artifacts: ${artifacts.map(item => item.id).join(', ')}`) +
  (gaps.length ? `\ngaps: ${gaps.join(', ')}` : ''));
process.exitCode = errors.length ? 1 : 0;
