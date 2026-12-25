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
    'contracts.mjs', 'providers.mjs', 'diagnosis.mjs', 'crash-comparison.mjs', 'external-crash-replay.mjs', 'model-settings.mjs', 'model-stream.mjs', 'evidence.mjs', 'config.mjs', 'settings-catalog-concurrency.mjs', 'bridge.mjs', 'agent-runtime.mjs', 'toolchain.mjs', 'quickfix.mjs', 'api20.mjs', 'release-evidence.mjs', 'protocol-2.0.mjs', 'live-providers.mjs',
    'acceptance/acceptance.mjs', 'development-baseline.mjs', 'module-scope.mjs', 'design.mjs', 'ui-design.mjs', 'assets.mjs', 'visual-golden.mjs', 'live-product.mjs',
    'environment.mjs', 'heavy.mjs', 'runtime-install.mjs', 'distribution.mjs', 'cli.mjs', 'dsh-plugin.mjs', 'dsh-desktop-smoke.mjs', 'memory.mjs', 'evolution.mjs', 'knowledge-search.mjs', 'boundaries.mjs', 'docs.mjs', 'rules.mjs', 'panel.mjs', 'configuration.mjs', 'mock-rules.mjs', 'structured.mjs', 'skills.mjs', 'ai-eval.mjs', 'test-run.mjs', 'acceptance-status.mjs', 'real-projects.mjs', 'p1-quality.mjs', 'performance.mjs',
    'p2-scan.mjs', 'p2-fix.mjs', 'p2-eval.mjs', 'p2-timeline.mjs', 'pack-device-issues.mjs', 'self-built-dataset.mjs', 'baseline.mjs', 'trend.mjs', 'publish.mjs', 'api26.mjs', 'design-material.mjs', 'appanalyzer.mjs', 'release-crash.mjs', 'gates.mjs', 'preflight.mjs', 'pc.mjs', 'startup.mjs', 'skill-review.mjs', 'report-compare.mjs', 'knowledge-community.mjs', 'offline-privacy.mjs', 'cplusplus.mjs'].includes(entry)) throw Error('VALIDATION_ENTRY');
  // 并发用例自行用 esbuild 构造两个独立 Bridge；其 esbuild 需要保留原生模块位置。
  const selfBundled = entry === 'settings-catalog-concurrency.mjs';
  const output = selfBundled ? path.join(import.meta.dirname, entry) : path.join(temp, 'run.mjs');
  if (!selfBundled) await build({ entryPoints: [path.join(import.meta.dirname, entry)], outfile: output,
    bundle: true, platform: 'node', format: 'esm', target: 'node22',
    loader: { '.ets': 'ts' }, resolveExtensions: ['.ts', '.ets', '.mjs', '.js', '.json'],
    banner: { js: 'import { createRequire as __require } from "node:module"; const require = __require(import.meta.url);' } });
  const cwd = path.resolve(import.meta.dirname, '../../..');
  const args = process.argv.slice(3);
  if (entry === 'cli.mjs' && args.length === 0) {
    // CLI scenarios start fresh real child processes; apply the same deadline to each case,
    // rather than charging 28 independent scenarios against one process deadline.
    const list = spawnSync(process.execPath, [output, '--list-cases'], { cwd, encoding: 'utf8', timeout: 10000 });
    if (list.error || list.status !== 0) throw list.error ?? Error(`CLI case discovery failed: ${list.stderr}`);
    const cases = JSON.parse(list.stdout);
    if (!Array.isArray(cases) || !cases.length || cases.some(name => typeof name !== 'string' || !name))
      throw Error('CLI case discovery returned an invalid list');
    const failures = [];
    for (const name of cases) {
      const result = spawnSync(process.execPath, [output, '--case', name], { cwd, stdio: 'inherit', timeout: 120000 });
      if (result.error || result.status !== 0) {
        failures.push(name);
        console.error(`CLI case failed: ${name} (${result.error?.code ?? result.status ?? result.signal})`);
      }
    }
    console.log(`CLI validation: ${cases.length - failures.length}/${cases.length} passed`);
    process.exitCode = failures.length ? 1 : 0;
  } else {
    // The visual matrix launches a separate renderer for each device, theme and page.
    const longRunning = entry === 'visual-golden.mjs' || (entry === 'bridge.mjs' && args.includes('--live-scan-endurance')) ||
      args.some(arg => ['--live-toolchain', '--live-build', '--live-install', '--live-deepseek', '--live-project'].includes(arg));
    const result = spawnSync(process.execPath, [output, ...args], { stdio: 'inherit', cwd,
      timeout: longRunning ? 600000 : 120000 });
    if (result.error) throw result.error;
    process.exitCode = result.status ?? 1;
  }
} finally { await fs.rm(temp, { recursive: true, force: true }); }
