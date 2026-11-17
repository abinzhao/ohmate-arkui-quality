import { build } from 'esbuild';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

// Pure logic runs against product sources; no second HarmonyOS project is created.
if (process.argv[2] === '--list') {
  const matrix = JSON.parse(await fs.readFile(path.join(import.meta.dirname, 'coverage.json'), 'utf8'));
  const entries = [...new Set(Object.values(matrix.requirements).flat().filter(name => name.endsWith('.mjs')))];
  console.log(JSON.stringify({ ...matrix, entries: await Promise.all(entries.map(async entry => ({
    entry, implemented: await fs.access(path.join(import.meta.dirname, entry)).then(() => true, () => false),
    command: `pnpm test ${entry}`
  }))) }, null, 2));
  process.exit(0);
}
const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-validation-'));
try {
  const entry = process.argv[2] ?? 'regression.mjs';
  if (!['appgallery.mjs', 'governance.mjs', 'deep.mjs', 'regression.mjs', 'repository.mjs', 'repair.mjs', 'evaluate.mjs', 'knowledge.mjs', 'knowledge-issues.mjs', 'knowledge-source.mjs',
    'contracts.mjs', 'providers.mjs', 'diagnosis.mjs', 'model-stream.mjs', 'evidence.mjs', 'config.mjs', 'bridge.mjs', 'agent-runtime.mjs', 'toolchain.mjs', 'quickfix.mjs', 'api20.mjs', 'release-evidence.mjs', 'protocol-2.0.mjs', 'live-providers.mjs',
    'acceptance/acceptance.mjs', 'module-scope.mjs', 'design.mjs', 'ui-design.mjs', 'assets.mjs', 'visual-golden.mjs', 'live-product.mjs',
    'environment.mjs', 'heavy.mjs', 'runtime-install.mjs', 'distribution.mjs', 'cli.mjs', 'dsh-plugin.mjs', 'memory.mjs', 'evolution.mjs', 'knowledge-search.mjs', 'boundaries.mjs', 'docs.mjs', 'rules.mjs', 'panel.mjs', 'configuration.mjs', 'mock-rules.mjs', 'structured.mjs', 'skills.mjs', 'ai-eval.mjs', 'test-run.mjs', 'acceptance-status.mjs', 'real-projects.mjs', 'p1-quality.mjs', 'performance.mjs',
    'p2-scan.mjs', 'p2-fix.mjs', 'p2-eval.mjs', 'p2-timeline.mjs', 'p5-independent.mjs', 'baseline.mjs', 'trend.mjs'].includes(entry)) throw Error('VALIDATION_ENTRY');
  const output = path.join(temp, 'run.mjs');
  await build({ entryPoints: [path.join(import.meta.dirname, entry)], outfile: output,
    bundle: true, platform: 'node', format: 'esm', target: 'node22',
    loader: { '.ets': 'ts' }, resolveExtensions: ['.ts', '.ets', '.mjs', '.js', '.json'],
    banner: { js: 'import { createRequire as __require } from "node:module"; const require = __require(import.meta.url);' } });
  const result = spawnSync(process.execPath, [output, ...process.argv.slice(3)], { stdio: 'inherit',
    cwd: path.resolve(import.meta.dirname, '../../..'),
    timeout: process.argv.includes('--live-toolchain') || process.argv.includes('--live-build') || process.argv.includes('--live-install') ||
      process.argv.includes('--live-deepseek') ? 600000 : 120000 });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
} finally { await fs.rm(temp, { recursive: true, force: true }); }
