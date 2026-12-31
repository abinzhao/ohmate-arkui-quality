import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';

const script = path.resolve('scripts/check-evidence.mjs');
const items = ['stream-refresh', 'approval-during-stream', 'cancel-stops-delta', 'result-replaces-delta',
  'protocol-2.1-rejects-old', 'presentation-matrix'];
const sha = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');
function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'quallens-evidence-'));
  const plugin = path.join(dir, 'plugin.zip'), har = path.join(dir, 'kit.har'), cli = path.join(dir, 'cli.tgz');
  fs.writeFileSync(plugin, 'plugin'); fs.writeFileSync(har, 'har'); fs.writeFileSync(cli, 'cli');
  return { dir, plugin, har, cli };
}
function run(f, extra = []) {
  return spawnSync(process.execPath, [script, '--evidence', f.dir, '--plugin', f.plugin, '--har', f.har,
    '--cli', f.cli, ...extra], { cwd: process.cwd(), encoding: 'utf8' });
}
function host(f, overrides = {}) {
  fs.writeFileSync(path.join(f.dir, 'shot.txt'), 'screenshot');
  fs.writeFileSync(path.join(f.dir, 'host-acceptance.json'), JSON.stringify({
    schemaVersion: 'quallens.host-evidence/2', generatedAt: new Date().toISOString(),
    package: { pluginZip: { path: f.plugin, sha256: sha(f.plugin) }, debugKitHar: { path: f.har, sha256: sha(f.har) },
      cliTgz: { path: f.cli, sha256: sha(f.cli) } },
    host: { version: 'DevEco 6.0', configuration: 'isolated', project: 'packages/QualLensDebugKit' },
    items: items.map(id => ({ id, status: 'verified', evidence: ['shot.txt'],
      verification: 'current-package-rerun', verifiedAt: new Date().toISOString() })), ...overrides
  }));
}
function live(f, status) {
  fs.writeFileSync(path.join(f.dir, 'live-providers.json'), JSON.stringify({
    schemaVersion: 'quallens.live-evidence/1', generatedAt: new Date().toISOString(), pluginSha256: sha(f.plugin),
    runs: ['deepseek'].map(provider => ({ provider, status,
      executedAt: status === 'success' ? new Date().toISOString() : null,
      durationMs: status === 'success' ? 10 : null, errorCode: null, usageObserved: status === 'success' }))
  }));
}

test('default evidence check reports unverified without failing development', () => {
  const f = fixture();
  try {
    const result = run(f);
    assert.equal(result.status, 0);
    assert.match(result.stdout, /host: unverified/);
    assert.match(result.stdout, /live: unverified/);
  } finally { fs.rmSync(f.dir, { recursive: true, force: true }); }
});

test('strict host evidence fails when missing and passes with bound evidence', () => {
  const f = fixture();
  try {
    assert.equal(run(f, ['--require-host-evidence']).status, 2);
    host(f);
    const passed = run(f, ['--require-host-evidence']);
    assert.equal(passed.status, 0, passed.stderr);
    assert.match(passed.stdout, /host: verified/);
    host(f, { host: { version: '', configuration: 'isolated', project: 'p' } });
    assert.equal(run(f, ['--require-host-evidence']).status, 2, 'empty host version must fail');
  } finally { fs.rmSync(f.dir, { recursive: true, force: true }); }
});

test('stale package hash or missing screenshot invalidates host evidence', () => {
  const f = fixture();
  try {
    host(f);
    fs.writeFileSync(f.plugin, 'rebuilt');
    assert.equal(run(f, ['--require-host-evidence']).status, 2, 'hash mismatch must invalidate');
    host(f);
    fs.rmSync(path.join(f.dir, 'shot.txt'));
    assert.equal(run(f, ['--require-host-evidence']).status, 2, 'missing evidence file must invalidate');
  } finally { fs.rmSync(f.dir, { recursive: true, force: true }); }
});

test('identity rebound evidence is not accepted as a current package rerun', () => {
  const f = fixture();
  try {
    host(f);
    const file = path.join(f.dir, 'host-acceptance.json');
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    data.items[0].verification = 'identity-rebound-only';
    fs.writeFileSync(file, JSON.stringify(data));
    const result = run(f, ['--require-host-evidence']);
    assert.equal(result.status, 2);
    assert.match(result.stderr, /HOST_EVIDENCE_REQUIRED/);
  } finally { fs.rmSync(f.dir, { recursive: true, force: true }); }
});

test('strict live evidence requires a successful run bound to the current plugin', () => {
  const f = fixture();
  try {
    assert.equal(run(f, ['--require-live']).status, 2);
    live(f, 'skipped');
    assert.equal(run(f, ['--require-live']).status, 2);
    live(f, 'success');
    const passed = run(f, ['--require-live']);
    assert.equal(passed.status, 0, passed.stderr);
    assert.match(passed.stdout, /live: verified/);
    fs.writeFileSync(f.plugin, 'new plugin');
    assert.equal(run(f, ['--require-live']).status, 2, '旧插件的成功记录不能给当前插件计分');
    const recordFile = path.join(f.dir, 'live-providers.json');
    const record = JSON.parse(fs.readFileSync(recordFile, 'utf8'));
    delete record.pluginSha256; fs.writeFileSync(recordFile, JSON.stringify(record));
    assert.equal(run(f, ['--require-live']).status, 2, '未登记发布包身份的历史记录保持待验');
  } finally { fs.rmSync(f.dir, { recursive: true, force: true }); }
});

test('宿主按登记的原件目录读取，真实模型使用自己的记录且各自绑定当前产物', () => {
  const f = fixture();
  try {
    const hostDir = path.join(f.dir, 'current-host'); fs.mkdirSync(hostDir);
    host({ ...f, dir: hostDir }); live(f, 'success');
    const file = path.join(hostDir, 'host-acceptance.json');
    const args = ['--host-record', file, '--host-sha256', sha(file), '--require-host-evidence', '--require-live'];
    assert.equal(run(f, args).status, 0, '两项来源可分别核验');
    const original = fs.readFileSync(file);
    fs.appendFileSync(file, '\n');
    assert.equal(run(f, args).status, 2, '已登记的宿主清单变化时仍须拒绝');
    fs.writeFileSync(file, original);
    fs.unlinkSync(path.join(hostDir, 'shot.txt'));
    const changed = run(f, args);
    assert.equal(changed.status, 2);
    assert.match(changed.stdout, /^host: unverified/m);
    assert.match(changed.stdout, /^live: verified/m);
  } finally { fs.rmSync(f.dir, { recursive: true, force: true }); }
});
