import fs from 'node:fs';
import path from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';
import { productIdentity, sha256 } from './acceptance-status.mjs';

const root = path.resolve(import.meta.dirname, '..');
if (Number(process.versions.node.split('.')[0]) !== 22) throw Error('CI_NODE22_REQUIRED');
const sdk = process.env.DEVECO_SDK_HOME;
const metadataFile = sdk ? path.join(sdk, 'default/openharmony/ets/oh-uni-package.json') : '';
const metadata = metadataFile && fs.existsSync(metadataFile) ? JSON.parse(fs.readFileSync(metadataFile)) : null;
const fullSdk = metadata && String(metadata.apiVersion).split('.')[0] === '26';
if (!fullSdk) console.log('CI_SDK_UNAVAILABLE: using portable checks; SDK cases are SKIP/unverified, not passed');
const output = path.join(root, '.ci/evidence');
fs.mkdirSync(output, { recursive: true });
function run(name, args) {
  const result = spawnSync('pnpm', args, { cwd: root, encoding: 'utf8', timeout: 900000, maxBuffer: 32 * 1024 * 1024 });
  const text = (result.stdout ?? '') + (result.stderr ?? '');
  fs.writeFileSync(path.join(output, name + '.log'), text);
  process.stdout.write(text);
  if (result.error || result.status !== 0) throw Error(`CI_FAILED:${name}`);
  return text;
}
run('install', ['install', '--frozen-lockfile', '--ignore-scripts']);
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
const expectedEntries = execFileSync(process.execPath, ['scripts/test-all.mjs', '--list'], { cwd: root, encoding: 'utf8' }).trim().split('\n').length;
const passedEntries = (full.match(/^PASS  /gm) ?? []).length, skippedEntries = (full.match(/^SKIP  /gm) ?? []).length;
if (passedEntries + skippedEntries !== expectedEntries || /^FAIL  /m.test(full) || fullSdk && skippedEntries)
  throw Error('CI_SUITE_RESULT');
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
fs.writeFileSync(path.join(output, 'result.json'), JSON.stringify({ schemaVersion: 'quallens.ci-evidence/1',
  commit: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(), node: process.version,
  sdk: fullSdk ? { status: 'verified-environment', apiVersion: metadata.apiVersion, metadataHash: sha256(JSON.stringify(metadata)) } : { status: 'unavailable', verification: 'not-run' }, productSource: source,
  regression: { tests, passed, failed: 0, skipped },
  full: { entries: expectedEntries, passed: passedEntries, failed: 0, skippedSuites: skippedEntries },
  distribution: receipt.files, status: 'passed', boundary: 'Executed checks only; missing SDK cases are skipped, never counted as passed. No device/live-model/independent accuracy claim' }, null, 2) + '\n');
