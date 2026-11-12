import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ProcessRunner } from './process/runner.js';
import { catalogFromLock, OFFICIAL_REGISTRY, type Catalog, type Lockfile } from './catalog.js';

export interface LatestVersion {
  version: string;
  integrity: string;
  tarball: string;
  checkedAt: string;
}

export interface ResolveOptions {
  signal: AbortSignal;
  registry?: string;
  node?: string;
  runner?: ProcessRunner;
  fetch?: typeof fetch;
}

const VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const MAX_METADATA = 512 * 1024;

function registryOf(options: ResolveOptions): string {
  const registry = options.registry ?? OFFICIAL_REGISTRY;
  if (registry !== OFFICIAL_REGISTRY) throw Error('ENVIRONMENT_REGISTRY_UNSUPPORTED');
  return registry;
}

/** Fetch only the small `latest` document; the dependency closure is resolved separately on install. */
export async function fetchLatestVersion(options: ResolveOptions): Promise<LatestVersion> {
  const registry = registryOf(options);
  const response = await (options.fetch ?? fetch)(`${registry}/@deveco/deveco-cli/latest`, {
    redirect: 'error', signal: AbortSignal.any([options.signal, AbortSignal.timeout(8000)])
  });
  if (!response.ok) throw Error(`ENVIRONMENT_REGISTRY_HTTP_${response.status}`);
  if (Number(response.headers.get('content-length')) > MAX_METADATA) throw Error('ENVIRONMENT_REGISTRY_LIMIT');
  const text = await response.text();
  if (Buffer.byteLength(text) > MAX_METADATA) throw Error('ENVIRONMENT_REGISTRY_LIMIT');
  let value: { name?: unknown; version?: unknown; dist?: { integrity?: unknown; tarball?: unknown } };
  try { value = JSON.parse(text); } catch { throw Error('ENVIRONMENT_REGISTRY_JSON'); }
  if (value.name !== '@deveco/deveco-cli' || typeof value.version !== 'string' || !VERSION.test(value.version))
    throw Error('ENVIRONMENT_REGISTRY_VERSION');
  const integrity = value.dist?.integrity, tarball = value.dist?.tarball;
  if (typeof integrity !== 'string' || !/^sha512-[a-zA-Z0-9+/]{86}==$/.test(integrity) ||
    typeof tarball !== 'string' || !tarball.startsWith(`${registry}/`))
    throw Error('ENVIRONMENT_REGISTRY_ARTIFACT');
  return { version: value.version, integrity, tarball, checkedAt: new Date().toISOString() };
}

async function npmCli(node: string): Promise<string> {
  const candidates = [
    process.env.npm_execpath,
    path.join(path.dirname(node), '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    ...String(process.env.PATH ?? '').split(path.delimiter).filter(Boolean).map(folder => path.join(folder, 'npm'))
  ].filter((value): value is string => Boolean(value));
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
  if (version !== 'latest' && !VERSION.test(version)) throw Error('ENVIRONMENT_VERSION');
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
    if (version !== 'latest' && catalog.cliVersion !== version) throw Error('ENVIRONMENT_VERSION_MISMATCH');
    return catalog;
  } finally {
    await fs.rm(temporary, { recursive: true, force: true }).catch(() => undefined);
    if (ownedRunner) await ownedRunner.close().catch(() => undefined);
  }
}

export async function resolveLatestCatalog(options: ResolveOptions): Promise<Catalog> {
  const latest = await fetchLatestVersion(options);
  const catalog = await resolveCatalog(latest.version, options);
  const cli = catalog.platforms[Object.keys(catalog.platforms)[0] ?? '']?.find(item => item.path === 'node_modules/@deveco/deveco-cli');
  if (cli && cli.integrity !== latest.integrity) throw Error('ENVIRONMENT_INTEGRITY_MISMATCH');
  return catalog;
}
