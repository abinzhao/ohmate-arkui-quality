import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { localModel, traeModel } from '../packages/core-bridge/src/agent-providers.js';

const decision = { type: 'final', text: '连接正常', tool: '', arguments: {}, citations: [] };
test('本地模型拒绝远端地址及重定向，结构化结果才可进入循环', async () => {
  assert.throws(() => localModel({ endpoint: 'https://example.com', model: 'test' }), /ENDPOINT/);
  const server = http.createServer((req, res) => {
    if (req.url?.includes('redirect')) { res.writeHead(302, { location: 'https://example.com' }); res.end(); }
    else { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(decision) } }] })); }
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as { port: number }).port;
  try {
    const model = localModel({ endpoint: `http://127.0.0.1:${port}`, model: 'fixture' });
    assert.equal((await model.complete([], new AbortController().signal)).text, '连接正常');
    await assert.rejects(localModel({ endpoint: `http://127.0.0.1:${port}/redirect`, model: 'fixture' }).complete([], new AbortController().signal));
  } finally { server.close(); }
});
async function cli(body: string, action: (file: string) => Promise<void>) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ohmate-provider-'));
  try {
    const file = path.join(dir, 'trae-fixture');
    await fs.writeFile(file, `#!${process.execPath}\n${body}`);
    await fs.chmod(file, 0o700);
    await action(file);
  } finally { await fs.rm(dir, { recursive: true, force: true }); }
}
test('TRAE实验通道默认关闭；启用后stdin传入、空工作目录、JSONL协议、无用户源码参数', async () => {
  assert.throws(() => traeModel({ enabled: false }), /DISABLED/);
  await cli(`let input='';process.stdin.on('data',x=>input+=x);process.stdin.on('end',()=>{
    const a=process.argv.slice(2);
    if(!a.includes('--ignore-user-config')||!a.includes('--ephemeral')||!a.includes('read-only')||!a.includes('--disallowed-tool')||!a.includes('--output-schema'))process.exit(2);
    if(!input.includes('fixture prompt')||a.includes('fixture prompt'))process.exit(3);
    console.log(JSON.stringify({type:'item.completed',item:{type:'agent_message',text:${JSON.stringify(JSON.stringify(decision))}}}));
    console.log(JSON.stringify({type:'turn.completed'}));
  });`, async file => {
    const model = traeModel({ enabled: true, path: file });
    assert.equal((await model.complete([{ role: 'user', content: 'fixture prompt' }], new AbortController().signal)).text, '连接正常');
  });
});
test('TRAE协议错误、原生工具调用、输出洪水和取消均终止，不采信部分输出', async () => {
  for (const body of [
    `console.log('not json')`,
    `console.log(JSON.stringify({type:'item.started',item:{type:'command_execution',command:'echo wrong'}}));setInterval(()=>{},1000)`,
    `process.stdout.write('x'.repeat(600000));setInterval(()=>{},1000)`
  ]) await cli(body, async file => {
    await assert.rejects(traeModel({ enabled: true, path: file }).complete([], new AbortController().signal), /TRAE_/);
  });
  await cli('setInterval(()=>{},1000)', async file => {
    const controller = new AbortController();
    const pending = traeModel({ enabled: true, path: file }).complete([], controller.signal);
    setTimeout(() => controller.abort(), 30);
    await assert.rejects(pending, /CANCELLED/);
  });
});
test('CLI error事件归类为模型错误并脱敏，不误报工具调用', async () => {
  await cli(`console.log(JSON.stringify({type:'item.completed',item:{type:'error',message:'model unavailable token=fixture-secret'}}))`, async file => {
    await assert.rejects(traeModel({ enabled: true, path: file }).complete([], new AbortController().signal), error => {
      assert.match(String(error), /TRAE_MODEL_ERROR/);
      assert.ok(!String(error).includes('fixture-secret'));
      return true;
    });
  });
});
test('CLI非致命notice后仍能接收完整结果，但必须有turn.completed', async () => {
  await cli(`console.log(JSON.stringify({type:'item.completed',item:{type:'error',message:'Skill descriptions were shortened'}}));
    console.log(JSON.stringify({type:'item.completed',item:{type:'agent_message',text:${JSON.stringify(JSON.stringify(decision))}}}));
    console.log(JSON.stringify({type:'turn.completed'}));`, async file => {
    assert.equal((await traeModel({ enabled: true, path: file }).complete([], new AbortController().signal)).text, '连接正常');
  });
});
