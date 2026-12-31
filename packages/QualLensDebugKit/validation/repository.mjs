import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { execFileSync, spawnSync } from 'node:child_process';

const { listCleanTargets, cleanRepository } = await import(pathToFileURL(path.resolve('scripts/clean.mjs')).href);
const productDocuments = ['docs/internals/technical-design.md', 'docs/internals/milestones.md',
  'docs/internals/product-design.md', 'docs/internals/acceptance-report.md'];
test('两平台在成功作业中保留本次 CI 回执，隐藏文件不能被静默跳过', async () => {
  const workflow = await fs.readFile('.github/workflows/ci.yml', 'utf8');
  const uploads = workflow.split(/uses:\s*actions\/upload-artifact@v4\s*\n/).slice(1);
  assert.equal(uploads.length, 2);
  for (const suffix of uploads) {
    const step = suffix.split(/\n\s*(?:- name:|[\w-]+:\n\s+name:)/)[0];
    assert.match(step, /include-hidden-files:\s*true\b/);
    assert.match(step, /if-no-files-found:\s*error\b/);
    assert.match(step, /path:\s*\$\{\{\s*steps\.verify\.outputs\.receipt\s*\}\}/);
  }
  assert.equal((workflow.match(/id: verify\n\s+run:/g) ?? []).length, 2);
  const gitcode = await fs.readFile('.gitcode/workflows/ci.yml', 'utf8');
  assert.match(gitcode, /QUALLENS_CI_RECEIPT_STDOUT:\s*['"]?1['"]?/);
  assert.match(gitcode, /node scripts\/ci-verify\.mjs --portable/);
});
test('secret scan checks tracked files and link targets without following directory symlinks', async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-secret-scan-'));
  const repo = path.join(temp, 'repo');
  const external = path.join(temp, 'outside');
  const marker = ['-----BEGIN', 'PRIVATE KEY-----'].join(' ');
  try {
    await fs.mkdir(repo);
    await fs.mkdir(external);
    await fs.writeFile(path.join(external, 'sample.txt'), marker);
    await fs.writeFile(path.join(repo, 'sample.txt'), 'public sample');
    await fs.symlink(external, path.join(repo, 'directory-link'), 'dir');
    await fs.symlink(path.join(external, 'sample.txt'), path.join(repo, 'file-link'), 'file');
    execFileSync('git', ['init', '-q', repo]);
    execFileSync('git', ['add', '--', 'sample.txt', 'directory-link', 'file-link'], { cwd: repo });
    const scan = () => spawnSync(process.execPath, [path.resolve('scripts/check-secrets.mjs')], { cwd: repo, encoding: 'utf8' });
    const clean = scan();
    assert.equal(clean.status, 0, clean.stderr);
    await fs.writeFile(path.join(repo, 'sample.txt'), marker);
    const flagged = scan();
    assert.equal(flagged.status, 1);
    assert.match(flagged.stderr, /sample\.txt:1 私钥/);
    assert.doesNotMatch(flagged.stderr, /file-link|directory-link/);
  } finally { await fs.rm(temp, { recursive: true, force: true }); }
});

test('facts check accepts CRLF checkouts and still rejects stale snapshots', async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-facts-'));
  const facts = 'docs/_generated/facts.md';
  try {
    for (const name of [facts, 'scripts/docs-facts.mjs', 'package.json', 'packages/core/src/quality-analysis.ts',
      'packages/core/src/fault-static-rules.ts', 'packages/core/src/fault-rules.ts', 'packages/cli/src/arguments.ts',
      'packages/core/src/appgallery/appgallery-rules.ts', 'packages/core/resources/knowledge/manifest.json',
      'packages/core/resources/skills/catalog.json', 'docs/acceptance/capabilities.json']) {
      const target = path.join(temp, name);
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.writeFile(target, (await fs.readFile(name, 'utf8')).replace(/\r?\n/g, '\r\n'));
    }
    const check = () => spawnSync(process.execPath, [path.join(temp, 'scripts/docs-facts.mjs'), '--check'], { encoding: 'utf8' });
    const unchanged = check();
    assert.equal(unchanged.status, 0, unchanged.stderr);
    await fs.appendFile(path.join(temp, facts), '过期内容\r\n');
    const stale = check();
    assert.equal(stale.status, 1);
    assert.match(stale.stderr, /事实快照已过期/);
  } finally { await fs.rm(temp, { recursive: true, force: true }); }
});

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
test('clean preserves untracked rules, documentation and files selected only by suffix', async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-clean-source-'));
  const retained = ['CLAUDE.md', 'AGENTS.override.md', 'README.en.md', 'PRODUCT.md', 'notes.md', 'session.log', 'input.zip',
    'tests/new.test.mjs', 'demo/source.ts', 'fixtures/source.ts', 'acceptance/reviewer.json', 'evidence/current.json',
    'scripts/local-helper.mjs', 'packages/QualLensDebugKit/.quallens/reports/current.json'];
  try {
    execFileSync('git', ['init', '-q', temp]);
    await fs.mkdir(path.join(temp, 'build'));
    for (const file of retained) {
      await fs.mkdir(path.dirname(path.join(temp, file)), { recursive: true });
      await fs.writeFile(path.join(temp, file), 'owned by the developer, not by this cleanup');
    }
    await fs.writeFile(path.join(temp, '.gitignore'), 'scripts/local-helper.mjs\n');
    const targets = await cleanRepository(temp, { dist: false, dryRun: true });
    assert.deepEqual(targets, ['build'], 'only known generated directories may enter the cleanup plan');
    await fs.access(path.join(temp, 'build'));
    await cleanRepository(temp, { dist: false });
    for (const file of retained) assert.equal(await fs.readFile(path.join(temp, file), 'utf8'),
      'owned by the developer, not by this cleanup', file);
  } finally { await fs.rm(temp, { recursive: true, force: true }); }
});

test('clean stops rather than reporting success when a planned target gains tracked source', async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-clean-drift-'));
  let remove;
  const originalRm = fs.rm.bind(fs);
  try {
    execFileSync('git', ['init', '-q', temp]);
    for (const name of ['scripts', 'build', 'coverage']) await fs.mkdir(path.join(temp, name));
    remove = mock.method(fs, 'rm', async (target, options) => {
      await originalRm(target, options);
      if (target === path.join(temp, 'build')) {
        await fs.writeFile(path.join(temp, 'coverage', 'new-source.ts'), 'export const retained = true;');
        execFileSync('git', ['add', 'coverage/new-source.ts'], { cwd: temp });
      }
    });
    await assert.rejects(cleanRepository(temp, { dist: false }), /CLEAN_TARGET_CHANGED/);
    assert.equal(await fs.readFile(path.join(temp, 'coverage/new-source.ts'), 'utf8'), 'export const retained = true;');
  } finally {
    remove?.mock.restore();
    await originalRm(temp, { recursive: true, force: true });
  }
});

test('AtomGit release dry-run plans a frozen receipt, tag and four artifacts without rebuilding', () => {
  const result = spawnSync(process.execPath,
    ['scripts/release-atomgit.mjs', '--owner', 'fixture', '--repo', 'fixture'],
    { cwd: path.resolve('.'), encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  const plan = JSON.parse(result.stdout);
  assert.equal(plan.mode, 'dry-run');
  assert.equal(plan.repository, 'fixture/fixture');
  assert.match(plan.tag, /^v\d+\.\d+\.\d+/);
  assert.ok(plan.steps.some(step => step.includes('创建或确认标签')));
  assert.ok(plan.steps.some(step => step.includes('准备回执')));
  assert.ok(plan.steps.every(step => !step.includes('build:dist')));
  if (plan.artifacts.length) {
    const names = plan.artifacts.map(item => item.name).sort();
    const expected = ['SHA256SUMS', `quallens-deveco-plugin-${plan.version}.zip`, `quallens-cli-${plan.version}.tgz`,
      `quallens-debug-kit-${plan.version}.har`, `quallens-dsh-plugin-${plan.version}.tgz`];
    if (names.includes('dsh-market-index.json')) expected.push('dsh-market-index.json');
    assert.deepEqual(names, expected.sort());
  }
});
test('发行准备拒绝缺少值或未知参数', () => {
  const invoke = args => spawnSync(process.execPath, ['scripts/release-all.mjs', ...args], { encoding: 'utf8' });
  for (const args of [['--review-record'], ['--review-record', 'review.json'], ['--review-recod', 'review.json'], ['--version']]) {
    const result = invoke(args);
    assert.notEqual(result.status, 0, `应报告参数错误：${args.join(' ')}`);
    assert.match(result.stderr, /RELEASE_ARGUMENT/);
  }
  const help = invoke(['--help']);
  assert.equal(help.status, 0);
  assert.match(help.stdout, /--prepare[^\n]*--version/);
  assert.doesNotMatch(help.stdout, /--review-record/);
});

test('同版本重新准备时，即使工作树或发行输入提前失效也撤销旧准备回执', async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-prepare-stale-'));
  try {
    await fs.cp(path.resolve('scripts'), path.join(temp, 'scripts'), { recursive: true });
    const version = '1.2.3-rc.1';
    const meta = path.join(temp, 'package.json');
    await fs.writeFile(meta, JSON.stringify({ version }));
    await fs.writeFile(path.join(temp, '.gitignore'), '/scripts/\n/build/\n');
    const git = (...args) => execFileSync('git', args, { cwd: temp, stdio: 'ignore' });
    git('init', '-q'); git('add', '.');
    git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'fixture');
    await fs.mkdir(path.join(temp, 'build'));
    const marker = path.join(temp, 'build', 'release-prepared-' + version + '.json');
    const other = path.join(temp, 'build', 'release-prepared-1.2.2.json');
    await fs.writeFile(other, '历史版本的占位文件');
    const invoke = args => spawnSync(process.execPath, ['scripts/release-all.mjs', ...args], { cwd: temp, encoding: 'utf8' });
    for (const dirty of [true, false]) {
      if (dirty) await fs.appendFile(meta, '\n');
      else await fs.writeFile(meta, JSON.stringify({ version }));
      await fs.writeFile(marker, '仅用于观察是否撤销的占位文件');
      assert.equal(invoke(['--version', version]).status, 0);
      assert.ok((await fs.stat(marker)).isFile(), '只读计划不撤销准备回执');
      const result = invoke(['--prepare', '--version', version]);
      assert.equal(result.status, 1);
      assert.match(result.stderr, dirty ? /RELEASE_DIRTY/ : /ENOENT/);
      await assert.rejects(fs.access(marker), { code: 'ENOENT' });
      assert.equal(await fs.readFile(other, 'utf8'), '历史版本的占位文件');
    }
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

test('repository check rejects ignored command entries and imports even when they exist locally', async () => {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-entrypoints-'));
  try {
    execFileSync('git', ['init', '-q', temp]);
    await fs.mkdir(path.join(temp, 'scripts'));
    await fs.mkdir(path.join(temp, 'docs/internals'), { recursive: true });
    for (const name of ['README.md', ...productDocuments])
      await fs.writeFile(path.join(temp, name), '# Repository fixture\n');
    await fs.cp('scripts/check-repository.mjs', path.join(temp, 'scripts/check-repository.mjs'));
    await fs.writeFile(path.join(temp, '.gitignore'), 'scripts/ignored.mjs\n');
    await fs.writeFile(path.join(temp, 'scripts/ignored.mjs'), 'export const value = 1;\n');
    const check = () => spawnSync(process.execPath, [path.join(temp, 'scripts/check-repository.mjs')], { encoding: 'utf8' });
    await fs.writeFile(path.join(temp, 'package.json'), JSON.stringify({ scripts: { preflight: 'node scripts/ignored.mjs' } }));
    const entry = check();
    assert.notEqual(entry.status, 0, 'a local ignored file is absent from a clean source checkout');
    assert.match(entry.stderr, /未纳入源码清单/);
    await fs.writeFile(path.join(temp, 'package.json'), '{"scripts":{}}');
    await fs.writeFile(path.join(temp, 'scripts/main.mjs'), "import { value } from './ignored.mjs';\n");
    const dependency = check();
    assert.notEqual(dependency.status, 0);
    assert.match(dependency.stderr, /未纳入源码清单/);
    await fs.writeFile(path.join(temp, '.gitignore'), '');
    assert.equal(check().status, 0, 'new non-ignored source is reviewable before staging');
  } finally { await fs.rm(temp, { recursive: true, force: true }); }
});

test('device walkthrough reports input-method consent instead of timing out', async () => {
  const { systemBlockers } = await import(pathToFileURL(path.resolve('packages/QualLensDebugKit/validation/system-consent.mjs')).href);
  assert.deepEqual(systemBlockers([{ id: 'demo-root', text: '调试中心' }]), []);
  assert.deepEqual(systemBlockers([{ id: 'Paf.Permission.appName', text: '小艺输入法' },
    { id: 'Paf.Permission.button_confirm', text: '同意' }]), ['输入法隐私授权（Paf.Permission.*）']);
  assert.deepEqual(systemBlockers([{ text: '请选择中文键盘布局' }, { text: '下一步' }]), ['输入法键盘布局向导']);
  assert.deepEqual(systemBlockers([{ id: 'Paf.Permission.appName' }, { text: '请选择中文键盘布局' }]),
    ['输入法隐私授权（Paf.Permission.*）', '输入法键盘布局向导']);
  assert.deepEqual(systemBlockers(undefined), []);
  const { consentBlock } = await import(pathToFileURL(path.resolve('packages/QualLensDebugKit/validation/system-consent.mjs')).href);
  const block = consentBlock('text-input', ['输入法键盘布局向导']);
  assert.equal(block.status, 'blocked');
  assert.equal(block.blocked.stage, 'text-input');
  assert.deepEqual(block.blocked.blockers, ['输入法键盘布局向导']);
  assert.ok(block.blocked.hint.includes('重跑'));
  assert.deepEqual(block.step, { id: 'system-consent-required', status: 'blocked',
    observed: { stage: 'text-input', blockers: ['输入法键盘布局向导'] } });
});

test('设备走查识别手机与平板的系统另存窗口', async () => {
  const { isSystemSavePicker } = await import(pathToFileURL(path.resolve('packages/QualLensDebugKit/validation/system-save-picker.mjs')).href);
  assert.equal(isSystemSavePicker([{ id: 'dialog_confirm' }, { id: 'new_document_icon' }]), true);
  // API26 平板真实布局的最小结构；省略文件名、目录内容和坐标。
  assert.equal(isSystemSavePicker([{ type: 'SheetPage', children: [{ type: 'Column', children: [
    { type: 'TextInput', id: 'pickerFileNameTextInput' }, { type: 'Button', text: '保存' },
    { type: 'Row', children: [{ type: 'Text', text: '选择路径' }] },
  ] }] }]), true);
});

test('设备走查不把普通保存按钮或不完整的文件选择页当成系统另存', async () => {
  const { isSystemSavePicker } = await import(pathToFileURL(path.resolve('packages/QualLensDebugKit/validation/system-save-picker.mjs')).href);
  const fileName = { type: 'TextInput', id: 'pickerFileNameTextInput' };
  const save = { type: 'Button', text: '保存' };
  const pathLabel = { type: 'Text', text: '选择路径' };
  assert.equal(isSystemSavePicker([fileName, save, pathLabel]), false);
  assert.equal(isSystemSavePicker([{ type: 'SheetPage', children: [fileName, pathLabel] }, save]), false);
  assert.equal(isSystemSavePicker([{ type: 'SheetPage', children: [save, pathLabel] }]), false);
  assert.equal(isSystemSavePicker([{ id: 'dialog_confirm' }]), false);
});
