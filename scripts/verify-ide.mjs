import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { readEvidence } from './evidence.mjs';
const root = path.resolve(import.meta.dirname, '..');
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const metadata = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
const zip = path.join(root, `adapters/deveco/build/distributions/ohmate-deveco-plugin-${metadata.version}.zip`);
const output = path.join(root, 'build/ide-verification');
await fs.mkdir(output, { recursive: true });
const checks = [], missing = [];
async function check(name, action) {
  try { const detail = await action(); checks.push({ name, status: 'passed', detail }); }
  catch (error) { checks.push({ name, status: 'failed', error: String(error) }); }
}
function unzip(args) {
  const result = spawnSync('/usr/bin/unzip', args, { maxBuffer: 16 * 1024 * 1024 });
  assert.equal(result.status, 0, result.stderr.toString());
  return result.stdout;
}
await check('actual-distribution-content-and-identity', async () => {
  const entries = unzip(['-Z1', zip]).toString().trim().split('\n');
  assert.ok(entries.every(s => !path.isAbsolute(s) && !s.split('/').includes('..')));
  assert.ok(!entries.some(s => s !== 'ohmate/core/ohmate-debug-kit.har' &&
    /(?:sdk|node_modules|host-verification|\.pem|\.env|\.hap|\.har)(?:\/|$)/i.test(s)));
  const files = entries.filter(s => !s.endsWith('/'));
  assert.deepEqual(files.toSorted(), [
    'ohmate/LICENSE', 'ohmate/core/LICENSE', 'ohmate/core/bridge.mjs', 'ohmate/core/hvigor-plugin.cjs',
    'ohmate/core/manifest.json', 'ohmate/core/restore.mjs', 'ohmate/core/knowledge.json.gz', 'ohmate/core/ohmate-debug-kit.har',
    `ohmate/lib/ohmate-deveco-plugin-${metadata.version}.jar`
  ].toSorted());
  const manifest = JSON.parse(unzip(['-p', zip, 'ohmate/core/manifest.json']).toString());
  assert.equal(manifest.schemaVersion, '1.0'); assert.equal(manifest.version, metadata.version);
  assert.equal(manifest.kit.available, true); assert.equal(manifest.kit.minimumApi, 26);
  for (const [name, expected] of Object.entries(manifest.files)) {
    assert.ok(['bridge.mjs', 'hvigor-plugin.cjs', 'LICENSE', 'restore.mjs', 'knowledge.json.gz', 'ohmate-debug-kit.har'].includes(name));
    const content = unzip(['-p', zip, `ohmate/core/${name}`]);
    assert.equal(hash(content), expected);
    assert.equal(hash(await fs.readFile(path.join(root, 'build/node', name))), expected);
  }
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'ohmate-jar-verify-'));
  try {
    const jar = path.join(temporary, 'plugin.jar');
    await fs.writeFile(jar, unzip(['-p', zip, `ohmate/lib/ohmate-deveco-plugin-${metadata.version}.jar`]));
    const classes = unzip(['-Z1', jar]).toString();
    assert.ok(!classes.includes('io/ohmate/host/'));
    for (const name of ['manifest.json', ...Object.keys(manifest.files)]) {
      assert.deepEqual(unzip(['-p', jar, `core/${name}`]), unzip(['-p', zip, `ohmate/core/${name}`]),
        `单 JAR 必须包含一致的 Core 资源：${name}`);
    }
    const descriptor = unzip(['-p', jar, 'META-INF/plugin.xml']).toString();
    assert.match(descriptor, /<id>io\.ohmate\.arkui\.quality<\/id>/);
    assert.ok(descriptor.includes(`<version>${metadata.version}</version>`));
    assert.match(descriptor, /since-build="261" until-build="261\.\*"/);
    assert.ok(!descriptor.includes('verification'));
  } finally { await fs.rm(temporary, { recursive: true, force: true }); }
  return { zipHash: hash(await fs.readFile(zip)), version: metadata.version, files, manifest };
});
const records = [
  ['native-task-workbench-ui', 'IDE-host/ui-result.json'],
  ['native-main-path', 'IDE-host/host-result.json'],
  ['native-lifecycle', 'IDE-host/lifecycle-result.json'],
  ['native-edges', 'IDE-host/edges-result.json'],
  ['native-scheduler', 'IDE-host/scheduler-result.json'],
  ['native-indicators', 'IDE-host/indicators-result.json'],
  ['native-commit-ui', 'IDE-host/commit-ui-result.json'],
  ['native-integration-sync', 'IDE-host/integration-sync-result.json'],
  ['native-commit-failure-and-cancellation', 'IDE-host/check-failures-result.json'],
  ['native-frozen-performance', 'IDE-host/performance-result.json'],
  ['knowledge-mechanisms-source-review', 'IDE-019-029/knowledge-review.json'],
  ['actual-local-model', 'IDE-019-029/real-model-result.json'],
  ['actual-model-host-path', 'IDE-host/real-model-host-result.json'],
  ['native-process-exit', 'IDE-host/recovery-observe-result.json'],
  ['native-process-recovery', 'IDE-host/recovery-recover-result.json'],
  ['hvigor-identities-and-compile-edges', 'IDE-025-033/hvigor-edges/result.json'],
  ['exported-bundle-no-ide', 'IDE-bundle/result.json'],
  ['installed-current-distribution', 'IDE-package/install-result.json'],
  ['clean-rebuild', 'IDE-package/repro-result.json']
];
for (const [name, relative] of records) await check(name, async () => {
  const data = await readEvidence(root, `docs/acceptance/${relative}`);
  const record = JSON.parse(data);
  assert.equal(record.status, 'passed');
  assert.ok(record.cases?.length || record.contentIdentity);
  if (name === 'native-task-workbench-ui') assert.equal(record.zipHash, hash(await fs.readFile(zip)),
    '任务工作台证据必须对应当前发行ZIP');
  if (name === 'clean-rebuild') assert.equal(record.contentIdentity, hash(await fs.readFile(zip)),
    '可复现证据必须对应当前发行ZIP');
  if (name === 'installed-current-distribution') {
    assert.equal(record.zipHash, hash(await fs.readFile(zip)), '安装证据必须对应当前发行ZIP');
    assert.ok(record.files.length >= 7 && record.files.every(f => f.hash === f.expected && f.isolatedHostHash === f.expected));
  }
  if (name === 'native-frozen-performance') {
    assert.equal(record.budgetHash, hash(await fs.readFile(path.join(root, 'docs/acceptance/IDE-host/performance-budget.json'))));
    assert.deepEqual(record.failedBudgets, []);
  }
  if (name === 'exported-bundle-no-ide') assert.deepEqual(record.manifest,
    JSON.parse(await fs.readFile(path.join(root, 'build/node/manifest.json'), 'utf8')),
    '导出包证据必须对应当前随附包');
  return { evidence: relative, sha256: hash(data), cases: record.cases, limitations: record.limitations };
});
const checklist = await fs.readFile(path.join(root, 'OHMate-IDE-MVP任务清单.md'), 'utf8');
const tasks = [...checklist.matchAll(/^- \[([ x])\] (IDE-\d{3}) /gm)].map(m => ({ id: m[2], completed: m[1] === 'x' }));
assert.equal(tasks.length, 36);
missing.push(...tasks.filter(t => !t.completed).map(t => t.id));
const report = { schemaVersion: '1.0', version: metadata.version,
  status: checks.some(c => c.status === 'failed') ? 'failed' : missing.length ? 'incomplete' : 'passed',
  checks, completedTasks: tasks.filter(t => t.completed).length, totalTasks: 36, missing,
  limitations: ['最低支持宿主与合格独立真值集仍缺少；当前宿主、受控系统日志和真实模型不代表官方验收',
    '原生VCS面板及异常矩阵只执行提交检查，未实际提交；HAR设备测试及生产行为按专项结果记录，完整设备能力和物理断电未验'] };
await fs.writeFile(path.join(output, 'result.json'), JSON.stringify(report, null, 2));
console.log(checks.map(c => `${c.name}: ${c.status}${c.error ? ` ${c.error}` : ''}`).join('\n'));
console.log(`IDE验收: ${report.status}；${report.completedTasks}/36；证据：build/ide-verification/result.json`);
if (report.status !== 'passed') process.exitCode = 1;
