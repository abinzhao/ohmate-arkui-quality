import fs from 'node:fs/promises';
import path from 'node:path';
import { docs, discoverFiles, type DocsData } from '../packages/core/src/index.js';
import { verifyExamples } from '../packages/hvigor-plugin/src/examples.js';

async function main() {
  const root = path.resolve(process.argv[2] ?? 'tests/fixtures/OHMateIdeFixture');
  const snapshots = await discoverFiles(root);
  const run = await docs({ projectRoot: root, files: snapshots.files, targetApi: 26 });
  const verification = await verifyExamples(root, run);
  const output = path.resolve('build/example-verification');
  await fs.mkdir(output, { recursive: true });
  await fs.writeFile(path.join(output, 'result.json'), JSON.stringify({ run, verification }, null, 2));
  await fs.writeFile(path.join(output, 'build.log'), verification.log);
  const data = run.data as DocsData;
  console.log(JSON.stringify({ status: run.status, examples: data.examples.map(e => ({ file: e.file, status: e.status })),
    exitCode: verification.exitCode, report: path.join(output, 'result.json') }, null, 2));
  process.exitCode = verification.exitCode || (run.status !== 'completed' ? 1 : 0);
}
main().catch(e => { console.error(e.message); process.exitCode = 1; });
