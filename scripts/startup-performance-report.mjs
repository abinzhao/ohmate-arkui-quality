import fs from 'node:fs/promises';
import path from 'node:path';

// 将隔离宿主的证据合成为可归档 JSON；性能门禁从原始样本重算判定。
const [release, local, ...extra] = process.argv.slice(2);
if (!release || !local || extra.length) throw Error('用法：startup-performance-report.mjs <发行包 output> <本地包 output>');

async function readTrial(folder) {
  const read = async name => JSON.parse(await fs.readFile(path.join(folder, name), 'utf8'));
  const [pack, raw, cleanup, result] = await Promise.all([
    read('package.json'), read('startup-sample.json'), read('host-cleanup.json'),
    fs.readFile(path.join(folder, 'result.txt'), 'utf8')
  ]);
  if (pack?.schemaVersion !== 'quallens.host-package/1' || !pack.startupConditions ||
      pack.host?.buildNumber !== pack.startupConditions.hostBuild ||
      pack.validation?.sha256 !== pack.startupConditions.validationSha256 ||
      !Array.isArray(raw?.samples) || !result.startsWith('PASS\n') || cleanup?.status !== 'passed')
    throw Error('STARTUP_PERF_EVIDENCE: 缺少真实宿主、样本或正常退出记录');
  return { at: pack.generatedAt, pluginSha256: pack.plugin.sha256, conditions: pack.startupConditions,
    nativeFirst: raw.nativeFirst, warmup: raw.warmup, samples: raw.samples };
}

const [baseline, candidate] = await Promise.all([readTrial(release), readTrial(local)]);
console.log(JSON.stringify({ schemaVersion: 'quallens.startup-performance/1', baseline, candidate }, null, 2));
