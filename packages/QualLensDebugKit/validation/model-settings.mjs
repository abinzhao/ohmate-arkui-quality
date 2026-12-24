import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { gzipSync } from 'node:zlib';
import { createInterface } from 'node:readline';
import { contentHash } from '../../contracts/src/index.ts';
import { configurationRequest } from '../../agent-runtime/src/config-service.ts';
import { providerCredential, withModelCredential } from '../../agent-runtime/src/providers/credentials.ts';
import { ConfigStore, defaultConfig } from '../../agent-runtime/src/storage/config.ts';

const credential = 'fixture-only-model-key-085';
const model = { id: 'flash', name: 'DeepSeek Flash',
  provider: { type: 'deepseek', endpoint: 'https://api.deepseek.com', model: 'deepseek-flash' } };

async function roots(t) {
  const home = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-model-settings-'));
  const previous = process.env.QUALLENS_HOME;
  process.env.QUALLENS_HOME = home;
  t.after(async () => {
    if (previous === undefined) delete process.env.QUALLENS_HOME;
    else process.env.QUALLENS_HOME = previous;
    await fs.rm(home, { recursive: true, force: true });
  });
  const first = path.join(home, 'first'), second = path.join(home, 'second');
  await fs.mkdir(first); await fs.mkdir(second);
  return { home, first, second };
}

const save = (root, expectedRevision, data = {}) => configurationRequest(root, {
  operation: 'model.settings.save', expectedRevision, models: [model], defaultModelId: model.id, ...data
});

test('保存模型和 Key 后新工程可直接读取且普通配置不回显 Key', async t => {
  const { first, second } = await roots(t);
  await save(first, 0, { keyChange: { modelId: model.id, action: 'replace', apiKey: credential } });
  const config = await configurationRequest(second, { operation: 'config.read' });
  assert.equal(config.modelSettings.defaultModelId, model.id);
  assert.equal(config.modelSettings.models[0].hasKey, true);
  assert.equal(config.config.models.length, 0);
  assert.ok(!JSON.stringify(config).includes(credential));
  assert.equal(await providerCredential(model.provider, new AbortController().signal), credential);
  assert.deepEqual(await configurationRequest(second, { operation: 'model.settings.reveal', modelId: model.id }),
    { apiKey: credential });
  assert.deepEqual(await configurationRequest(second, { operation: 'model.settings.reveal', modelId: model.id,
    expectedRevision: 1, provider: { ...model.provider, type: 'openai' } }), { apiKey: '' });
});

test('旧版本保存不能覆盖另一项目刚提交的默认模型', async t => {
  const { first, second } = await roots(t);
  await save(first, 0);
  const results = await Promise.allSettled([
    save(first, 1, { defaultModelId: '' }),
    save(second, 1)
  ]);
  assert.equal(results.filter(item => item.status === 'fulfilled').length, 1);
  assert.match(String(results.find(item => item.status === 'rejected')?.reason), /MODEL_SETTINGS_CONFLICT/);
  const config = await configurationRequest(second, { operation: 'config.read' });
  assert.equal(config.modelSettings.revision, 2);
});

test('显式预览旧工程只返回参数，跳过已有模型，不改默认项或原件', async t => {
  const { home, first, second } = await roots(t);
  const old = { ...model, id: 'old', provider: { ...model.provider, credential: { source: 'vault' } } };
  const other = { ...old, id: model.id, provider: { ...old.provider, model: 'alternate' } };
  await new ConfigStore(second).update(0, { ...defaultConfig(), models: [old, other], activeModelId: old.id });
  const legacy = path.join(second, '.quallens/agent/config.json'), bytes = await fs.readFile(legacy);
  // 指向不存在的路径：若导入触碰旧库，此夹具不会成功。
  await fs.mkdir(path.join(home, '.quallens'), { mode: 0o700 });
  await fs.symlink(path.join(home, 'unavailable'), path.join(home, '.quallens/model-vault'));
  await save(first, 0, { keyChange: { modelId: model.id, action: 'replace', apiKey: credential } });
  const read = await configurationRequest(second, { operation: 'config.read' });
  assert.deepEqual(read.config.models, []);
  assert.equal(read.modelSettings.models.length, 1);
  const preview = await configurationRequest(second, { operation: 'model.settings.importPreview' });
  assert.equal(preview.previousDefaultModelId, 'old');
  assert.equal(preview.duplicates[0].id, 'old');
  assert.equal(preview.available[0].id, 'flash-import-1');
  assert.equal(preview.available[0].provider.credential, undefined);
  await save(second, preview.revision, { models: [model, ...preview.available] });
  assert.deepEqual(await fs.readFile(legacy), bytes);
  assert.equal((await configurationRequest(second, { operation: 'config.read' })).modelSettings.defaultModelId, model.id);
  assert.equal(await providerCredential(other.provider, AbortSignal.timeout(1000)), credential);
});

test('损坏配置、非私有目录与链接不会作为空配置覆盖', async t => {
  const { home, first } = await roots(t);
  await save(first, 0);
  const file = path.join(home, '.quallens/models/config.json'), malformed = '{bad model file';
  await fs.writeFile(file, malformed);
  assert.match((await configurationRequest(first, { operation: 'config.read' })).modelSettings.error, /MODEL_SETTINGS_READ/);
  await assert.rejects(save(first, 0), /MODEL_SETTINGS_READ/);
  assert.equal(await fs.readFile(file, 'utf8'), malformed);
  await fs.rename(file, file + '.orig');
  await fs.symlink(file + '.orig', file);
  await assert.rejects(save(first, 0), /MODEL_SETTINGS_PATH/);
  assert.equal(await fs.readFile(file + '.orig', 'utf8'), malformed);
});

test('本轮继续使用接收时的 Key，新轮次读取替换后的值', async t => {
  const { first } = await roots(t);
  await save(first, 0, { keyChange: { modelId: model.id, action: 'replace', apiKey: credential } });
  const signal = AbortSignal.timeout(5000), replacement = 'fixture-replacement-key-085';
  await withModelCredential(model.provider, 1, signal, async () => {
    await save(first, 1, { keyChange: { modelId: model.id, action: 'replace', apiKey: replacement } });
    assert.equal(await providerCredential(model.provider, signal), credential);
  });
  assert.equal(await providerCredential(model.provider, signal), replacement);
});

test('重启 Bridge 后新工程用已保存 Key 生成登录页，并与 CLI 共用设置', { timeout: 25000 }, async t => {
  const { home, first, second } = await roots(t);
  const { build } = createRequire(path.resolve('package.json'))('esbuild');
  const bridge = path.join(home, 'bridge.mjs'), cli = path.join(home, 'quallens.mjs');
  for (const [entry, output] of [['packages/core-bridge/src/main.ts', bridge], ['packages/cli/src/main.ts', cli]]) {
    await build({ entryPoints: [entry], outfile: output, bundle: true, platform: 'node', format: 'esm', target: 'node22',
      banner: { js: 'import { createRequire as __r } from "node:module"; const require = __r(import.meta.url);' } });
  }
  await fs.writeFile(path.join(home, 'knowledge.json.gz'), gzipSync(JSON.stringify({ schemaVersion: '1.0', sources: [] })));
  const requests = [];
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString());
    requests.push({ authorized: req.headers.authorization === `Bearer ${credential}`, safeBody: !JSON.stringify(body).includes(credential) });
    if (!requests.at(-1).authorized) { res.writeHead(401); res.end(); return; }
    const content = body.messages.at(-1).content;
    const citation = /^工具观察 (tool-[a-f0-9-]+-\d+)/.exec(content)?.[1];
    const generated = requests.length === 1;
    const decision = generated ? { type: 'tool', text: '', tool: 'ui-design.generate', citations: [],
      arguments: { spec: { title: '登录页', subtitle: '登录门店工作台', pageType: 'form',
        hero: { title: '欢迎登录', description: '输入账号密码后继续。' },
        sections: [{ type: 'form', title: '账号登录', items: [{ title: '账号' }, { title: '密码' }] }],
        primaryAction: { label: '登录', kind: 'primary', icon: 'arrow' } } } }
      : { type: 'final', text: content === 'ping' ? 'pong' : '登录页已生成', tool: '', arguments: {}, citations: citation ? [citation] : [] };
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(decision) } }] }));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); return new Promise(resolve => server.close(resolve)); });
  const local = { id: 'local', name: 'Local test', provider: {
    type: 'local', endpoint: `http://127.0.0.1:${server.address().port}/v1`, model: 'fixture' } };
  const env = { HOME: home, PATH: '', LANG: 'en_US.UTF-8', DEVECO_CLI_STUDIO_PATH: '', DEVECO_CLI_CLT_PATH: '',
    QUALLENS_HOME: home, QUALLENS_MEMORY_EXTRACTION: 'off' };
  async function processRun(entry, cwd, args = [], request) {
    const child = spawn(process.execPath, [entry, ...args], { cwd, env, stdio: ['pipe', 'pipe', 'pipe'], timeout: 10000 });
    let out = '', err = '';
    child.stdout.on('data', data => { out += data; }); child.stderr.on('data', data => { err += data; });
    const closed = once(child, 'close');
    if (request) {
      child.stdin.write(request);
      const reads = createInterface({ input: child.stdout });
      for await (const line of reads) {
        const frame = JSON.parse(line);
        if (frame.requestId === 'model-settings-regression' && ['result', 'error'].includes(frame.messageType)) break;
      }
    }
    child.stdin.end();
    const [exit] = await closed;
    return { exit, out, err };
  }
  function invoke(root, taskType, payload) {
    return processRun(bridge, root, [], JSON.stringify({ schemaVersion: '2.1', messageType: 'request', taskType,
      requestId: 'model-settings-regression', payload, identity: { threadId: 'settings-fixture', turnId: 'settings-turn',
        generation: 1, inputHash: contentHash(JSON.stringify({ taskType })) } }) + '\n');
  }
  function terminal({ exit, out, err }) {
    assert.equal(exit, 0);
    assert.equal(out.includes(credential) || err.includes(credential), false, 'ordinary Bridge must not echo the key');
    const frame = out.trim().split('\n').map(JSON.parse).at(-1);
    assert.ok(frame?.requestId === 'model-settings-regression' && ['result', 'error'].includes(frame.messageType), out);
    return frame;
  }
  const stored = terminal(await invoke(first, 'runtime', { operation: 'model.settings.save', expectedRevision: 0,
    models: [local], defaultModelId: local.id, keyChange: { modelId: local.id, action: 'replace', apiKey: credential } }));
  assert.equal(stored.payload.modelSettings.models[0].hasKey, true);
  const read = terminal(await invoke(second, 'runtime', { operation: 'config.read' }));
  assert.equal(read.payload.modelSettings.defaultModelId, local.id);
  assert.equal(read.payload.config.models.length, 0);
  const prompt = '为门店店长设计一个手机登录页，提供账号密码输入与登录操作。';
  const design = terminal(await invoke(second, 'agent', { projectRoot: second, prompt, activeModelId: local.id, configRevision: 1,
    provider: local.provider, design: { options: { palette: 'teal', theme: 'light', style: 'spatial',
      devices: ['phone'], scope: 'single', pageType: 'form', locale: 'zh-CN' } } }));
  assert.equal(design.result?.status, 'completed', JSON.stringify(design.error ?? design.result?.missing));
  const artifact = design.result.data.designs[0].htmlArtifact.path;
  assert.match(await fs.readFile(path.join(second, artifact), 'utf8'), /<!doctype html>[\s\S]+登录页/);
  const probe = await processRun(cli, second, ['probe', '--format', 'json']);
  assert.equal(probe.exit, 0, probe.out);
  assert.equal(JSON.parse(probe.out).data.ok, true);
  assert.ok(requests.length >= 2 && requests.every(item => item.authorized && item.safeBody));
  const before = requests.length;
  const upgrade = await processRun(cli, second, ['probe', '--unlock-models', '--format', 'json']);
  assert.equal(JSON.parse(upgrade.out).code, 'MODEL_SETTINGS_UPGRADE');
  await terminal(await invoke(first, 'runtime', { operation: 'model.settings.save', expectedRevision: 1,
    models: [local], defaultModelId: '' }));
  const disabled = await processRun(cli, second, ['probe', '--format', 'json']);
  assert.equal(JSON.parse(disabled.out).code, 'MODEL_REQUIRED');
  assert.equal(requests.length, before);
});
