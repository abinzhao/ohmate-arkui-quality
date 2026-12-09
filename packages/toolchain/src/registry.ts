import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ProcessRunner } from './process/runner.js';
import { catalogFromLock, OFFICIAL_REGISTRY, type Catalog, type Lockfile } from './catalog.js';
import { npmCliCandidates } from './platform.js';

export interface ResolveOptions {
  signal: AbortSignal;
  registry?: string;
  node?: string;
  runner?: ProcessRunner;
}

const VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

function registryOf(options: ResolveOptions): string {
  const registry = options.registry ?? OFFICIAL_REGISTRY;
  if (registry !== OFFICIAL_REGISTRY) throw Error('ENVIRONMENT_REGISTRY_UNSUPPORTED');
  return registry;
}

async function npmCli(node: string): Promise<string> {
  const candidates = npmCliCandidates(node);
  for (const candidate of [...new Set(candidates)]) {
    try {
      const real = await fs.realpath(candidate);
      if (path.basename(real) === 'npm-cli.js' && (await fs.stat(real)).isFile()) return real;
    } catch { /* next candidate */ }
  }
  throw Error('ENVIRONMENT_NPM_UNAVAILABLE');
}

/** Resolve the full dependency closure with npm's lockfile resolver, without running lifecycle scripts. */
export async function resolveCatalog(version: string, options: ResolveOptions): Promise<Catalog> {
  const registry = registryOf(options);
  if (!VERSION.test(version)) throw Error('ENVIRONMENT_VERSION');
  const node = options.node ?? process.execPath, runner = options.runner ?? new ProcessRunner();
  const ownedRunner = options.runner ? undefined : runner;
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-catalog-'));
  try {
    await fs.writeFile(path.join(temporary, 'package.json'), JSON.stringify({
      name: 'quallens-catalog-resolve', version: '0.0.0', private: true,
      dependencies: { '@deveco/deveco-cli': version }
    }));
    const npmrc = path.join(temporary, '.npmrc');
    await fs.writeFile(npmrc, '');
    const npm = await npmCli(node);
    const result = await runner.run({
      executable: node,
      args: [npm, 'install', '--package-lock-only', '--ignore-scripts', '--no-audit', '--no-fund', '--prefer-online',
        '--include=optional', '--registry', registry],
      cwd: temporary,
      env: { NPM_CONFIG_CACHE: path.join(temporary, '.npm-cache'), NPM_CONFIG_USERCONFIG: npmrc,
        NPM_CONFIG_UPDATE_NOTIFIER: 'false', NPM_CONFIG_FUND: 'false', NPM_CONFIG_AUDIT: 'false' },
      timeoutMs: 90000, outputLimit: 256 * 1024
    }, options.signal);
    if (result.status !== 'completed') throw Error(`ENVIRONMENT_RESOLVE_FAILED: ${(result.stderr || result.stdout).slice(-800)}`);
    const lock = JSON.parse(await fs.readFile(path.join(temporary, 'package-lock.json'), 'utf8')) as Lockfile;
    const catalog = catalogFromLock(lock);
    if (catalog.cliVersion !== version) throw Error('ENVIRONMENT_VERSION_MISMATCH');
    return catalog;
  } finally {
    await fs.rm(temporary, { recursive: true, force: true }).catch(() => undefined);
    if (ownedRunner) await ownedRunner.close().catch(() => undefined);
  }
}
