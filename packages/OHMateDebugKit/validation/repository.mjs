import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { execFileSync, spawnSync } from 'node:child_process';

const { listCleanTargets, cleanRepository } = await import(pathToFileURL(path.resolve('scripts/clean.mjs')).href);
test('clean preserves unstaged product plans and can retain delivery artifacts', async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'ohmate-clean-'));
  try {
    execFileSync('git', ['init', '-q', temp]);
    for (const name of ['scripts', 'build', 'dist']) await fs.mkdir(path.join(temp, name));
    for (const name of ['OHMate技术方案.md', 'OHMate里程碑计划.md'])
      await fs.writeFile(path.join(temp, name), '# Product document\n');
    const targets = await listCleanTargets(temp, { dist: false });
    assert.ok(!targets.includes('OHMate技术方案.md'), 'technical design is permanent source');
    assert.ok(!targets.includes('OHMate里程碑计划.md'), 'milestones are permanent source');
    assert.ok(!targets.includes('dist'));
    await cleanRepository(temp, { dist: false });
    for (const name of ['OHMate技术方案.md', 'OHMate里程碑计划.md', 'dist'])
      await fs.access(path.join(temp, name));
    await assert.rejects(fs.access(path.join(temp, 'build')), { code: 'ENOENT' });
  } finally { await fs.rm(temp, { recursive: true, force: true }); }
});
test('clean preserves new documentation; repository check rejects broken and escaping local links', async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'ohmate-repository-'));
  try {
    execFileSync('git', ['init', '-q', temp]);
    for (const name of ['docs', 'scripts', 'build']) await fs.mkdir(path.join(temp, name));
    await fs.writeFile(path.join(temp, 'package.json'), '{"scripts":{}}');
    await fs.writeFile(path.join(temp, 'CONTRIBUTING.md'), '# Contributing\n');
    for (const name of ['OHMate技术方案.md', 'OHMate里程碑计划.md'])
      await fs.writeFile(path.join(temp, name), '# Product document\n');
    await fs.writeFile(path.join(temp, 'README.md'), '[Guide](docs/guide.md)\n');
    await fs.writeFile(path.join(temp, 'docs/guide.md'), '# Guide\n');
    const targets = await listCleanTargets(temp);
    assert.ok(targets.includes('build'));
    assert.ok(!targets.includes('docs'), 'unstaged formal documentation is source');
    assert.ok(!targets.includes('CONTRIBUTING.md'));
    await fs.cp('scripts/check-repository.mjs', path.join(temp, 'scripts/check-repository.mjs'));
    const check = () => spawnSync(process.execPath, [path.join(temp, 'scripts/check-repository.mjs')], { encoding: 'utf8' });
    assert.equal(check().status, 0);
    await fs.rename(path.join(temp, 'OHMate技术方案.md'), path.join(temp, 'design.tmp'));
    const missingDesign = check();
    assert.notEqual(missingDesign.status, 0);
    assert.match(missingDesign.stderr, /缺少正式文档/);
    await fs.rename(path.join(temp, 'design.tmp'), path.join(temp, 'OHMate技术方案.md'));
    await fs.writeFile(path.join(temp, 'docs/guide.md'), '[Missing](missing.md)\n');
    const broken = check();
    assert.notEqual(broken.status, 0);
    assert.match(broken.stderr, /本地链接失效/);
    await fs.writeFile(path.join(temp, 'docs/guide.md'), '[External](../../outside.md)\n');
    const outside = check();
    assert.notEqual(outside.status, 0);
    assert.match(outside.stderr, /仓库外/);
  } finally { await fs.rm(temp, { recursive: true, force: true }); }
});
