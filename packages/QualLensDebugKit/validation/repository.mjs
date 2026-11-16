import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { execFileSync, spawnSync } from 'node:child_process';

const { listCleanTargets, cleanRepository } = await import(pathToFileURL(path.resolve('scripts/clean.mjs')).href);
const productDocuments = ['docs/internals/technical-design.md', 'docs/internals/milestones.md',
  'docs/internals/product-design.md', 'docs/internals/acceptance-report.md'];
test('clean preserves unstaged product plans and can retain delivery artifacts', async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-clean-'));
  try {
    execFileSync('git', ['init', '-q', temp]);
    for (const name of ['scripts', 'build', 'dist']) await fs.mkdir(path.join(temp, name));
    const ideState = 'packages/QualLensDebugKit/.idea/workspace.xml';
    await fs.mkdir(path.dirname(path.join(temp, ideState)), { recursive: true });
    await fs.writeFile(path.join(temp, ideState), '<project>original IDE settings</project>');
    for (const name of productDocuments) {
      await fs.mkdir(path.dirname(path.join(temp, name)), { recursive: true });
      await fs.writeFile(path.join(temp, name), '# Product document\n');
    }
    const targets = await listCleanTargets(temp, { dist: false });
    assert.ok(!targets.includes('docs/internals/technical-design.md'), 'technical design is permanent source');
    assert.ok(!targets.includes('docs/internals/milestones.md'), 'milestones are permanent source');
    for (const name of productDocuments) assert.ok(!targets.includes(name), `${name} is permanent documentation`);
    assert.ok(!targets.includes('dist'));
    await cleanRepository(temp, { dist: false });
    for (const name of [...productDocuments, 'dist'])
      await fs.access(path.join(temp, name));
    assert.equal(await fs.readFile(path.join(temp, ideState), 'utf8'), '<project>original IDE settings</project>');
    await assert.rejects(fs.access(path.join(temp, 'build')), { code: 'ENOENT' });
  } finally { await fs.rm(temp, { recursive: true, force: true }); }
});
test('clean preserves new documentation; repository check rejects broken and escaping local links', async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-repository-'));
  try {
    execFileSync('git', ['init', '-q', temp]);
    for (const name of ['docs', 'scripts', 'build']) await fs.mkdir(path.join(temp, name));
    await fs.mkdir(path.join(temp, 'docs/internals'), { recursive: true });
    await fs.writeFile(path.join(temp, 'package.json'), '{"scripts":{}}');
    await fs.writeFile(path.join(temp, 'CONTRIBUTING.md'), '# Contributing\n');
    for (const name of productDocuments)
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
    for (const name of productDocuments) {
      const backup = `${name}.tmp`;
      await fs.rename(path.join(temp, name), path.join(temp, backup));
      const missingDesign = check();
      assert.notEqual(missingDesign.status, 0);
      assert.match(missingDesign.stderr, /缺少正式文档/);
      await fs.rename(path.join(temp, backup), path.join(temp, name));
    }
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
