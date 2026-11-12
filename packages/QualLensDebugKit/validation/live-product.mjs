import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { constants } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { ConfigStore, defaultConfig } from '../../agent-runtime/src/index.ts';

// Opt-in live verification for the final CLI. Prompts, model text and credentials never enter evidence.
const args = process.argv.slice(2);
const flag = name => args.includes(name);
const option = (name, fallback) => {
  const index = args.indexOf(name);
  return index >= 0 && args[index + 1] && !args[index + 1].startsWith('--') ? args[index + 1] : fallback;
};
if (flag('--help')) {
  console.log('node packages/QualLensDebugKit/validation/run.mjs live-product.mjs --live-deepseek [--cli PATH] [--output DIR] [--model deepseek-flash] [--credential-file FILE]');
  process.exit(0);
}
if (!flag('--live-deepseek') && !process.env.DEEPSEEK_API_KEY) {
  console.error('LIVE_OPT_IN_REQUIRED: 使用 --live-deepseek 或显式设置 DEEPSEEK_API_KEY');
  process.exit(2);
}

const root = process.cwd();
const modelId = option('--model', process.env.QUALLENS_LIVE_MODEL || 'deepseek-flash');
const cli = path.resolve(option('--cli', path.join(root, 'build/node/quallens.mjs')));
const credentialFile = path.resolve(option('--credential-file', path.join(root, '.local-model-key')));
const output = option('--output', undefined);
const runDirectory = output ? path.join(path.resolve(output), `live-product-${new Date().toISOString().replace(/[:.]/g, '-')}`)
  : await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-live-product-'));
if (output) {
  const stat = await fs.lstat(path.resolve(output));
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw Error('LIVE_OUTPUT: 输出目录必须是已有普通目录');
  await fs.mkdir(runDirectory, { mode: 0o700 });
}
const project = path.join(runDirectory, 'project');
const reportPath = path.join(runDirectory, 'live-product.json');
let key = '';

async function credential() {
  if (process.env.DEEPSEEK_API_KEY) {
    const value = process.env.DEEPSEEK_API_KEY.trim();
    if (!value || /[\s\0]/.test(value)) throw Error('LIVE_CREDENTIAL_FORMAT');
    return value;
  }
  const handle = await fs.open(credentialFile, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > 4096 || (stat.mode & 0o077)) throw Error('LIVE_CREDENTIAL_FILE');
    const value = (await handle.readFile('utf8')).trim();
    if (!value || /[\s\0]/.test(value)) throw Error('LIVE_CREDENTIAL_FORMAT');
    return value;
  } finally { await handle.close(); }
}
function scrub(value) {
  const text = String(value ?? '');
  return key ? text.split(key).join('[redacted]').slice(0, 2000) : text.slice(0, 2000);
}
async function write(relative, content) {
  const target = path.join(project, relative);
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(target, content);
}
async function copy(relative, source) {
  const target = path.join(project, relative);
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.copyFile(source, target);
}
async function fixture() {
  const json = value => JSON.stringify(value, null, 2);
  await write('build-profile.json5', json({ app: { products: [{ name: 'default', targetSdkVersion: '26', compatibleSdkVersion: '20' }] },
    modules: [{ name: 'entry', srcPath: './entry', targets: [{ name: 'default', applyToProducts: ['default'] }] }] }));
  await write('oh-package.json5', json({ name: 'quallens-live-fixture', version: '1.0.0' }));
  await write('hvigorfile.ts', 'export default { plugins: [] };\n');
  await write('AppScope/app.json5', json({ app: { bundleName: 'com.example.quallenslive', label: '$string:app_name', bundleType: 'app' } }));
  await write('AppScope/resources/base/element/string.json', json({ string: [
    { name: 'app_name', value: 'QualLens Live' }, { name: 'invite_notice', value: '必须使用邀请码才能登录' }
  ] }));
  await write('entry/oh-package.json5', json({ name: 'entry', version: '1.0.0' }));
  await write('entry/src/main/module.json5', json({ module: { name: 'entry', type: 'entry', deviceTypes: ['phone', 'tablet'],
    pages: '$profile:main_pages' } }));
  await write('entry/src/main/resources/base/profile/main_pages.json', json({ src: ['pages/Index'] }));
  await write('entry/src/main/resources/base/element/color.json', json({ color: [
    { name: 'brand_primary', value: '#4F7CFF' }, { name: 'page_background', value: '#F7F8FC' }
  ] }));
  await write('entry/src/main/resources/base/element/string.json', json({ string: [
    { name: 'title', value: '质量证据工作台' }, { name: 'action', value: '开始检查' }
  ] }));
  await write('entry/src/main/ets/pages/Index.ets', `@Entry\n@ComponentV2\nstruct Index {\n  @Local ready: boolean = false\n  build() {\n    Column({ space: 12 }) {\n      Text('质量证据工作台').fontSize(24).fontColor('#4F7CFF')\n      Text('本地优先 · 证据可追溯').fontSize(14).fontColor('#667085')\n      Button('开始检查').onClick(() => { this.ready = true })\n    }.width('100%').padding(24)\n  }\n}\n`);
  const screenshots = ['light-1.0-460-home.png', 'dark-1.0-460-settings-0.png', 'dark-1.0-460-tools-0.png'];
  for (const [index, name] of screenshots.entries())
    await copy(`review/shot-${index + 1}.png`, path.join(root, 'docs/evidence/host', name));
  await copy('brand/logo.png', path.join(root, 'packages/QualLensDebugKit/entry/src/main/resources/base/media/startIcon.png'));
  await write('review/crash.txt', 'Reason: TypeError\nError message: Cannot read property name of undefined\nStacktrace:\n at render (entry/src/main/ets/pages/Index.ets:12:1)\n');
  const config = defaultConfig();
  config.models = [{ id: 'deepseek-flash', name: `DeepSeek · ${modelId}`,
    provider: { type: 'deepseek', endpoint: 'https://api.deepseek.com', model: modelId, reasoning: 'high' } }];
  config.activeModelId = 'deepseek-flash';
  config.selection.product = 'default';
  await new ConfigStore(project).update(0, config);
}
function invoke(cliArgs, timeout = 300000) {
  const javascript = /\.(?:mjs|cjs|js)$/i.test(cli);
  const command = javascript ? process.execPath : cli;
  const commandArgs = javascript ? [cli, ...cliArgs] : cliArgs;
  const result = spawnSync(command, commandArgs, { cwd: project, encoding: 'utf8', timeout,
    maxBuffer: 32 * 1024 * 1024, env: { ...process.env, DEEPSEEK_API_KEY: key, NO_COLOR: '1' } });
  let value;
  try { value = JSON.parse(result.stdout); } catch { value = undefined; }
  return { status: result.status ?? 1, stdout: result.stdout, stderr: result.stderr, value,
    error: result.error ? scrub(result.error.message) : undefined };
}
async function command(name, cliArgs, accepted = [0, 2]) {
  const startedAt = Date.now();
  const result = invoke(cliArgs);
  if (!result.value) throw Error(`${name}: CLI 未返回 JSON；exit=${result.status}; ${scrub(result.stderr || result.error)}`);
  if (!accepted.includes(result.status)) throw Error(`${name}: exit=${result.status}; code=${result.value.code}; ${scrub(result.stderr)}`);
  return { ...result, durationMs: Date.now() - startedAt };
}
async function fileFacts(directory) {
  const facts = [];
  async function walk(current, prefix) {
    for (const entry of await fs.readdir(current, { withFileTypes: true })) {
      const file = path.join(current, entry.name), relative = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) { await walk(file, relative); continue; }
      if (!entry.isFile()) continue;
      const bytes = await fs.readFile(file);
      facts.push({ file: relative, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') });
    }
  }
  await walk(directory, '');
  return facts.sort((a, b) => a.file.localeCompare(b.file));
}
function qualityRun(value) {
  const candidates = [value?.data?.data, value?.data, value];
  return candidates.find(item => item && typeof item === 'object' && typeof item.taskType === 'string') ?? candidates[0];
}
const steps = [];
async function step(name, action) {
  const startedAt = Date.now();
  try {
    const data = await action();
    steps.push({ name, status: 'passed', durationMs: Date.now() - startedAt, data });
    console.log(`PASS ${name} ${Date.now() - startedAt}ms`);
    return data;
  } catch (error) {
    steps.push({ name, status: 'failed', durationMs: Date.now() - startedAt, error: scrub(error?.message || error) });
    console.error(`FAIL ${name}: ${scrub(error?.message || error)}`);
    throw error;
  }
}

try {
  key = await credential();
  await fixture();
  const version = await command('version', ['--version', '--format', 'json'], [0]);
  await step('models', async () => {
    const response = await fetch('https://api.deepseek.com/models', { headers: { authorization: `Bearer ${key}` },
      signal: AbortSignal.timeout(20000) });
    assert.equal(response.status, 200, `MODEL_HTTP: ${response.status}`);
    const body = await response.json();
    const ids = Array.isArray(body?.data) ? body.data.map(item => item?.id).filter(item => typeof item === 'string') : [];
    assert.ok(ids.includes(modelId), `模型 ${modelId} 不在 /models 返回列表中`);
    return { available: ids, selected: modelId };
  });
  await step('probe', async () => {
    const result = await command('probe', ['probe', '--format', 'json'], [0]);
    assert.equal(result.value.data?.ok, true);
    assert.equal(result.value.data?.model, modelId);
    assert.equal(result.value.data?.tools, true);
    return { protocol: result.value.data.protocol, model: result.value.data.model, tools: result.value.data.tools,
      reasoning: result.value.data.reasoning, status: result.value.data.status, latencyMs: result.value.data.latencyMs };
  });
  await step('agent', async () => {
    const result = await command('agent', ['agent', '--prompt', '用一句话说明当前工程是什么类型的 HarmonyOS 项目，不要修改任何文件。', '--format', 'json'], [0]);
    const run = qualityRun(result.value);
    assert.equal(run?.taskType, 'agent');
    assert.equal(run?.status, 'completed');
    return { status: run.status, findings: run.findings?.length ?? 0, turns: run.data?.turns?.length ?? run.data?.turn ?? null };
  });
  await step('crash', async () => {
    const result = await command('crash', ['analyze', '--input', 'review/crash.txt', '--kind', 'crash', '--format', 'json'], [0]);
    const run = qualityRun(result.value);
    assert.equal(run?.taskType, 'crash');
    assert.equal(run?.data?.top1Source, 'model');
    return { status: run.status, top1Source: run.data.top1Source, mechanism: run.data.top1?.mechanism?.id ?? run.data.top1?.mechanism ?? null };
  });
  await step('appgallery-ai', async () => {
    const result = await command('appgallery-ai', ['appgallery', 'check', '--ai', '--output', 'review/out', '--format', 'json'], [0, 2]);
    const run = qualityRun(result.value);
    const ai = run?.data?.ai;
    assert.ok(ai, 'AI 复核结果缺失');
    assert.ok(!['unavailable', 'failed', 'invalid', 'timeout'].includes(ai.status), `AI 状态：${ai.status}`);
    assert.equal(ai.assessments?.length, ai.requested?.length, 'AI 未逐项覆盖全部候选');
    return { status: run.status, aiStatus: ai.status, requested: ai.requested.length, assessed: ai.assessments.length,
      verdicts: ai.assessments.reduce((result, item) => ({ ...result, [item.verdict]: (result[item.verdict] ?? 0) + 1 }), {}),
      files: await fileFacts(path.join(project, 'review/out')) };
  });
  await step('design', async () => {
    const result = await command('design', ['design', 'preview', '--devices', 'phone,tablet', '--output', 'design-out', '--format', 'json'], [0, 2]);
    const run = qualityRun(result.value);
    assert.equal(run?.taskType, 'design-review');
    const files = await fileFacts(path.join(project, 'design-out'));
    const names = files.map(item => item.file);
    for (const required of ['design-review.html', 'design-review.md', 'design-review.json'])
      assert.ok(names.includes(required), `design output missing: ${required}`);
    const data = run.data ?? run, pages = data?.profile?.pages;
    return { status: run.status, pages: typeof pages === 'number' ? pages : pages?.length ?? 0, findings: run.findings?.length ?? 0, files };
  });
  await step('assets', async () => {
    const common = ['--shots', 'review/shot-1.png,review/shot-2.png,review/shot-3.png',
      '--title', '质量证据一目了然', '--subtitle', '本地优先，结果可追溯', '--devices', 'phone', '--theme', 'both',
      '--logo', 'brand/logo.png', '--format', 'json'];
    const validate = await command('assets-validate', ['assets', 'validate', ...common], [0]);
    const result = await command('assets', ['assets', 'poster', ...common, '--output', 'assets-out'], [0, 2]);
    const run = qualityRun(result.value);
    const data = run.data ?? run;
    const files = await fileFacts(path.join(project, 'assets-out'));
    assert.ok(files.some(item => item.file.endsWith('.svg')) && files.some(item => item.file.endsWith('.png')));
    return { status: run.status, validationStatus: validate.value.status, variants: data?.variants?.length ?? 0,
      validation: data?.validation, files };
  });
  await fs.writeFile(reportPath, JSON.stringify({ schemaVersion: 'quallens.live-product/1.0', generatedAt: new Date().toISOString(),
    cli: { version: version.value?.data?.version, pathKind: /\.(?:mjs|cjs|js)$/i.test(cli) ? 'javascript' : 'executable' },
    model: { selected: modelId, endpoint: 'https://api.deepseek.com' }, steps }, null, 2) + '\n', { mode: 0o600 });
  console.log(`LIVE_PRODUCT_OK ${reportPath}`);
} catch (error) {
  await fs.mkdir(path.dirname(reportPath), { recursive: true });
  await fs.writeFile(reportPath, JSON.stringify({ schemaVersion: 'quallens.live-product/1.0', generatedAt: new Date().toISOString(),
    model: { selected: modelId, endpoint: 'https://api.deepseek.com' }, steps }, null, 2) + '\n', { mode: 0o600 }).catch(() => {});
  console.error(`LIVE_PRODUCT_FAILED ${scrub(error?.message || error)}`);
  process.exitCode = 1;
} finally {
  key = '';
}
