import fs from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import assert from 'node:assert/strict';
const exec = promisify(execFile);
const hdc = '/Applications/DevEco-Studio.app/Contents/sdk/default/openharmony/toolchains/hdc';
const base = '/Users/bytedance/Documents/my-demo/HM/ohmate-studio/ohmate-arkui-quality/build/kit-loading-overhead/1793445337828';
const project = '/private/tmp/ohmate-device-acceptance-bxi98jxu/packages/OHMateDebugKit';
const rows = [];
const run = async (args) => (await exec(hdc, args, { cwd: project, timeout: 45000, maxBuffer: 12 * 1024 * 1024 })).stdout;
const summary = (text) => {
  const maps = new Map();
  for (const line of text.split('\n')) {
    const row = line.match(/^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(.+?)\s{2,}(.+?)\s*$/);
    if (row) {
      const name = row[11].trim();
      if (!name) { continue; }
      if (!maps.has(name)) maps.set(name, { rssKiB: 0, privateKiB: 0, pssKiB: 0, sizeKiB: 0 });
      const current = maps.get(name);
      current.sizeKiB += Number(row[1]); current.rssKiB += Number(row[2]);
      current.pssKiB += Number(row[3]); current.privateKiB += Number(row[6]) + Number(row[7]);
    }
  }
  assert.ok(maps.size > 20, 'Require actual system mapping rows');
  return Object.fromEntries(maps);
};
try {
  await exec('bash', ['/Users/bytedance/Documents/my-demo/HM/ohmate-studio/.trae/skills/harmonyos-deveco-cli/scripts/preflight.sh', project]);
  const listed = (await exec('devecocli', ['device', 'list', '--format', 'json'], { cwd: project })).stdout;
  const devices = JSON.parse(listed.slice(listed.indexOf('['), listed.lastIndexOf(']') + 1));
  assert.equal(devices.length, 1); assert.equal(devices[0].kind, 'emulator');
  for (const request of ['off', 'on']) {
    await run(['shell', 'aa', 'force-stop', 'io.ohmate.debug.demo']);
    assert.match(await run(['install', '-r', `${base}/${request}.hap`]), /success/i);
    await run(['shell', 'aa', 'start', '-a', 'EntryAbility', '-b', 'io.ohmate.debug.demo']);
    let nodes = [];
    for (let i = 0; i < 8; i++) {
      const text = (await exec('devecocli', ['ui', 'layout', '--format', 'json', '--mode', 'simplified'], { cwd: project })).stdout;
      const flatten = (list) => list.flatMap(n => [n, ...flatten(n.children ?? [])]);
      nodes = flatten(JSON.parse(text.slice(text.indexOf('['), text.lastIndexOf(']') + 1)));
      if (nodes.some(n => n.id === 'demo-counter') && (request === 'off' || nodes.some(n => n.text === '启用调试'))) break;
    }
    assert.equal(nodes.find(n => n.id === 'demo-counter')?.text, '0');
    assert.ok(!nodes.some(n => n.text === '停用采集'));
    const pid = (await run(['shell', 'pidof', 'io.ohmate.debug.demo'])).trim();
    assert.match(pid, /^\d+$/);
    const samples = [];
    for (let i = 0; i < 12; i++) {
      samples.push(await run(['shell', 'cat', `/proc/${pid}/status`]));
      await new Promise(resolve => setTimeout(resolve, 500));
    }
    const smaps = await run(['shell', 'hidumper', '--mem-smaps', pid, '-v']);
    await fs.writeFile(`/private/tmp/ohmate-loading-${request}-system.smaps`, smaps);
    rows.push({ request, rssKiB: Number(samples.at(-1).match(/^VmRSS:\s+(\d+)/m)?.[1]), mappings: summary(smaps) });
  }
  const names = new Set(rows.flatMap(r => Object.keys(r.mappings)));
  const delta = [...names].map(name => ({ name, off: rows[0].mappings[name]?.rssKiB ?? 0,
    on: rows[1].mappings[name]?.rssKiB ?? 0,
    deltaKiB: (rows[1].mappings[name]?.rssKiB ?? 0) - (rows[0].mappings[name]?.rssKiB ?? 0) }))
    .sort((a, b) => b.deltaKiB - a.deltaKiB);
  const result = { status: 'observed', packages: JSON.parse(await fs.readFile(`${base}/result.json`)).packages,
    rows, delta, limitation: 'One diagnostic pair only; smaps attribution is not a frozen-budget pass.' };
  await fs.writeFile('/private/tmp/ohmate-loading-attribution-system.json', JSON.stringify(result, null, 2));
  console.log(JSON.stringify({ rssKiB: rows.map(r => [r.request, r.rssKiB]), delta: delta.slice(0, 25) }, null, 2));
} finally {
  await run(['shell', 'aa', 'force-stop', 'io.ohmate.debug.demo']);
  await run(['install', '-r', `${base}/on.hap`]);
  await run(['shell', 'aa', 'start', '-a', 'EntryAbility', '-b', 'io.ohmate.debug.demo']);
}
