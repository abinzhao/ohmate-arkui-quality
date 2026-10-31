import fs from 'node:fs/promises';
import { createHash } from 'node:crypto';
const measured = JSON.parse(await fs.readFile('/private/tmp/ohmate-loading-attribution-system.json'));
const original = JSON.parse(await fs.readFile('/Users/bytedance/Documents/my-demo/HM/ohmate-studio/ohmate-arkui-quality/build/kit-loading-overhead/1793445337828/result.json'));
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const rows = measured.rows.map(row => ({ ...row,
  mappings: Object.fromEntries(Object.entries(row.mappings).filter(([name]) => name.trim())) }));
const names = new Set(rows.flatMap(row => Object.keys(row.mappings)));
const delta = [...names].map(name => ({ name, offRssKiB: rows[0].mappings[name]?.rssKiB ?? 0,
  onRssKiB: rows[1].mappings[name]?.rssKiB ?? 0,
  deltaRssKiB: (rows[1].mappings[name]?.rssKiB ?? 0) - (rows[0].mappings[name]?.rssKiB ?? 0) }))
  .sort((a, b) => b.deltaRssKiB - a.deltaRssKiB);
const rawFiles = [];
for (const name of ['off', 'on']) {
  const file = `/private/tmp/ohmate-loading-${name}-system.smaps`;
  rawFiles.push({ request: name, file, sha256: hash(await fs.readFile(file)) });
}
await fs.writeFile('/private/tmp/ohmate-loading-attribution-summary.json', JSON.stringify({
  status: 'observed', sourceHash: original.sourceHash, packages: original.packages, rawFiles, rows, delta,
  limitations: ['One diagnostic pair only; not a frozen-budget pass.',
    'Kernel status and hidumper mappings are collected at different instants.',
    'The empty-name total line is excluded from mapping sums.',
    'Direct /proc/pid/smaps access was denied; hidumper --mem-smaps was used without changing permissions.']
}, null, 2));
console.log(JSON.stringify(delta.slice(0, 6), null, 2));
