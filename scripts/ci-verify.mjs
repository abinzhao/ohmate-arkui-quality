import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { spawnSync, execFileSync } from 'node:child_process';
import { productIdentity, sha256 } from './acceptance-status.mjs';
import { readSuiteResult } from './test-entries.mjs';

const root = path.resolve(import.meta.dirname, '..');
if (Number(process.versions.node.split('.')[0]) !== 22) throw Error('CI_NODE22_REQUIRED');
const args = process.argv.slice(2);
if (args.length > 1 || args.length && !['--portable', '--require-sdk'].includes(args[0]))
  throw Error('用法：node scripts/ci-verify.mjs [--portable|--require-sdk]');
const sdk = process.env.DEVECO_SDK_HOME;
const fullSdk = args[0] === '--require-sdk' || !args.length && !!sdk;
const lane = fullSdk ? 'sdk' : 'portable';
let metadata, metadataHash, parser;
if (fullSdk) {
  if (!sdk) throw Error('CI_SDK_REQUIRED: 请设置 DEVECO_SDK_HOME');
  const ets = path.resolve(sdk, 'default/openharmony/ets');
  const metadataFile = path.join(ets, 'oh-uni-package.json');
  if (!fs.existsSync(metadataFile)) throw Error('CI_SDK_REQUIRED: 缺少 ETS SDK 元数据');
  const raw = fs.readFileSync(metadataFile);
  metadata = JSON.parse(raw);
  metadataHash = sha256(raw);
  if (String(metadata.apiVersion).split('.')[0] !== '26') throw Error('CI_SDK_API26_REQUIRED');
  parser = path.join(ets, 'build-tools/ets-loader/node_modules/typescript');
  try {
    const typescript = createRequire(import.meta.url)(parser);
    if (typescript.ScriptKind?.ETS !== 8 || typeof typescript.SyntaxKind?.StructDeclaration !== 'number')
      throw Error('非 ETS 解析器');
  } catch (error) { throw Error('CI_SDK_PARSER_REQUIRED: API26 ETS 解析器不可用', {cause: error}); }
  if (!fs.existsSync(path.join(ets, 'component/common.d.ts'))) throw Error('CI_SDK_DECLARATIONS_REQUIRED');
} else {
  console.log('CI_PORTABLE: SDK 集成用例跳过，不签发完整 SDK 结论');
}
const evidenceRoot = path.join(root, '.ci/evidence');
fs.mkdirSync(evidenceRoot, { recursive: true });
const output = fs.mkdtempSync(path.join(evidenceRoot, lane + '-'));
const env = {...process.env, QUALLENS_MEMORY_EXTRACTION: 'off', DEVECO_CLI_DISABLE_TELEMETRY: '1',
  DEVECO_CLI_DISABLE_UPDATE: 'all', ...(parser ? {QUALLENS_ARKTS_PARSER: parser} : {})};
function run(name, args) {
  const result = spawnSync('pnpm', args, { cwd: root, env, encoding: 'utf8', timeout: 900000, maxBuffer: 32 * 1024 * 1024 });
  const text = (result.stdout ?? '') + (result.stderr ?? '');
  fs.writeFileSync(path.join(output, name + '.log'), text);
  process.stdout.write(text);
  if (result.error || result.status !== 0) throw Error(`CI_FAILED:${name}`);
  return text;
}
run('install', ['install', '--frozen-lockfile', '--ignore-scripts']);
// 便携与 SDK 分线都缺少 DevEco CLI，不能构建 Debug Kit HAR；仅构建测试所需的 JS 运行包。
run('build-node', ['build:ci-node']);
run('check', ['check']);
const regression = run('regression', fullSdk ? ['test'] : ['run', 'test', 'regression.mjs', '--portable']);
const number = (text, key) => Number(new RegExp(`^# ${key} (\\d+)$`, 'm').exec(text)?.[1]);
const tests = number(regression, 'tests');
const passed = number(regression, 'pass');
const skipped = number(regression, 'skipped');
const expectedSkips = fullSdk ? [] : [
  'render parsing and direct high-frequency work are detected; deferred work and safe values are excluded',
  'scan distinguishes missing SDK declarations from an invalid project root',
];
const skippedNames = [...regression.matchAll(/^ok \d+ - (.+?) # SKIP(?: .*)?$/gm)].map(match => match[1]).sort();
if (passed < 1 || tests !== passed + skipped || skipped !== expectedSkips.length ||
    JSON.stringify(skippedNames) !== JSON.stringify(expectedSkips) ||
    ['fail', 'cancelled', 'todo'].some(key => number(regression, key) !== 0))
  throw Error('CI_REGRESSION_RESULT');
const full = run('full', fullSdk ? ['test:all'] : ['run', 'test:all', '--portable']);
const suiteResult = readSuiteResult(full, lane);
const source = productIdentity(root);
const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'))).version;
const receipt = JSON.parse(fs.readFileSync(path.join(root, 'docs/acceptance/DISTRIBUTION.json')));
const expected = new Set([
  `quallens-deveco-plugin-${version}.zip`,
  `quallens-debug-kit-${version}.har`,
  `quallens-cli-${version}.tgz`,
  `quallens-dsh-plugin-${version}.tgz`
]);
const receiptNames = new Set((receipt.files ?? []).map(file => file.name));
if (receipt.schemaVersion !== 'quallens.distribution-source/2' || receipt.productSource.sha256 !== source.sha256 ||
    receipt.version !== version || receipt.files.length !== expected.size ||
    [...expected].some(name => !receiptNames.has(name)) ||
    receipt.files.some(file => !/^[a-f0-9]{64}$/.test(file.sha256) || !Number.isSafeInteger(file.bytes) || file.bytes < 1))
  throw Error('CI_DISTRIBUTION_SOURCE_IDENTITY');
const receiptFile = path.join(output, 'result.json');
fs.writeFileSync(receiptFile, JSON.stringify({ schemaVersion: 'quallens.ci-evidence/1',
  commit: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(), node: process.version,
  lane, sdk: fullSdk ? { status: 'verified-environment', apiVersion: metadata.apiVersion, metadataHash, verification: 'passed' }
    : { status: 'not-requested', verification: 'not-run' }, productSource: source,
  regression: { tests, passed, failed: 0, skipped, skippedNames },
  full: suiteResult,
  distribution: receipt.files, status: 'passed', boundary: 'Executed checks only; missing SDK cases are skipped, never counted as passed. No device/live-model/independent accuracy claim' }, null, 2) + '\n');
// 只有成功写盘的本次作业才能给出附件路径。GitCode 与本地终端也可按日志定位原件。
const relativeReceipt = path.relative(root, receiptFile).split(path.sep).join('/');
if (process.env.GITHUB_ACTIONS === 'true' && process.env.GITHUB_OUTPUT)
  fs.appendFileSync(process.env.GITHUB_OUTPUT, `receipt=${relativeReceipt}\n`);
console.log(`CI_RECEIPT: ${relativeReceipt}`);
if (process.env.QUALLENS_CI_RECEIPT_STDOUT === '1') {
  const bytes = fs.readFileSync(receiptFile);
  console.log(`CI_RECEIPT_SHA256: ${sha256(bytes)}`);
  process.stdout.write('CI_RECEIPT_BEGIN\n' + bytes.toString('utf8') + 'CI_RECEIPT_END\n');
}
