import fs from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import assert from 'node:assert/strict';
const exec = promisify(execFile);
const hdc = '/Applications/DevEco-Studio.app/Contents/sdk/default/openharmony/toolchains/hdc';
const project = '/private/tmp/ohmate-device-acceptance-bxi98jxu/packages/OHMateDebugKit';
const out = '/private/tmp/ohmate-memory-20261031';
const run = async (cmd, args) => (await exec(cmd, args, {cwd:project, timeout:30000, maxBuffer:8*1024*1024})).stdout;
const shell = args => run(hdc, ['shell', ...args]);
const flat = nodes => nodes.flatMap(n => [n, ...flat(n.children ?? [])]);
async function layout() {
  const text = await run('devecocli', ['ui','layout','--format','json','--mode','simplified']);
  return flat(JSON.parse(text.slice(text.indexOf('['), text.lastIndexOf(']')+1)));
}
async function tap(node) {
  assert.ok(node?.clickable);
  const [l,t,r,b] = node.bounds;
  await run('devecocli',['ui','click',String(Math.round((l+r)/2)),String(Math.round((t+b)/2))]);
}
const pid = (await shell(['pidof','io.ohmate.debug.demo'])).trim();
assert.match(pid,/^\d+$/);
async function sample(stage) {
  const text = await shell(['cat',`/proc/${pid}/status`]);
  await fs.writeFile(`${out}/${stage}-status.txt`, text);
  const vm = key => Number(text.match(new RegExp(`^${key}:\\s+(\\d+) kB`,'m'))?.[1])*1024;
  return {stage,at:Date.now(),rssBytes:vm('VmRSS'),rssAnonBytes:vm('RssAnon'),rssFileBytes:vm('RssFile'),
    threads:Number(text.match(/^Threads:\s+(\d+)/m)?.[1])};
}
const rows=[await sample('baseline')];
let nodes = await layout();
assert.ok(nodes.some(n=>n.text==='启用调试'),'Start from fresh disabled Demo');
await tap(nodes.find(n=>n.text==='启用调试'));
const seen = new Set();
const deadline = Date.now()+200000;
while(Date.now()<deadline) {
  const text=await shell(['hilog','-x','-P',pid,'-e','OHMATE_ALLOCATION:']);
  for(const stage of [...text.matchAll(/OHMATE_ALLOCATION:([\w-]+)/g)].map(m=>m[1])) {
    if(seen.has(stage)) continue;
    seen.add(stage);
    rows.push(await sample(stage));
    console.log(JSON.stringify(rows.at(-1)));
  }
  if(seen.has('panel-open')) break;
  await new Promise(r=>setTimeout(r,800));
}
assert.ok(seen.has('panel-open'));
nodes=await layout();
await fs.writeFile(`${out}/panel-layout.json`,JSON.stringify(nodes,null,2));
await tap(nodes.find(n=>n.id==='ohmate.close'));
rows.push(await sample('panel-closed'));
await fs.writeFile(`${out}/allocation-result.json`,JSON.stringify({kind:'diagnostic-only',pid,rows},null,2));
console.log(`saved ${out}/allocation-result.json`);
