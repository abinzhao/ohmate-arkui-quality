import { createHash } from 'node:crypto';

export const OFFICIAL_REGISTRY = 'https://registry.npmjs.org';
export const SUPPORTED_PLATFORMS = ['darwin-arm64', 'darwin-x64', 'linux-arm64', 'linux-x64',
  'win32-x64', 'win32-arm64'] as const;

export interface CatalogPackage {
  path: string;
  version: string;
  url: string;
  integrity: string;
  file: string;
  license: string;
}

export interface Catalog {
  schemaVersion: 1;
  registry: string;
  resolvedAt: string;
  cliVersion: string;
  knowledgebaseVersion: string | null;
  platforms: Record<string, CatalogPackage[]>;
}

export interface LockPackage {
  version?: string;
  resolved?: string;
  integrity?: string;
  license?: string;
  os?: string[];
  cpu?: string[];
  dependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
  hasInstallScript?: boolean;
}

export interface Lockfile {
  lockfileVersion?: number;
  packages: Record<string, LockPackage>;
}

const OPTIONAL_ROOTS = ['@deveco/deveco-cli-common', '@deveco/deveco-cli-knowledgebase'];

function platformParts(platform: string): [string, string] {
  const [os, cpu] = platform.split('-');
  if (!os || !cpu) throw Error('CATALOG_PLATFORM');
  return [os, cpu];
}

function selectedPackages(lock: Lockfile, platform: string): CatalogPackage[] {
  const [os, cpu] = platformParts(platform);
  const selected = new Set<string>();
  const visit = (key: string, optional = false): void => {
    const pkg = lock.packages[key];
    if (!pkg) {
      if (optional) return;
      throw Error(`CATALOG_DEPENDENCY_MISSING: ${key}`);
    }
    if ((pkg.os && !pkg.os.includes(os)) || (pkg.cpu && !pkg.cpu.includes(cpu))) {
      if (optional) return;
      throw Error(`CATALOG_PLATFORM_MISMATCH: ${key}`);
    }
    if (selected.has(key)) return;
    if (pkg.hasInstallScript) throw Error(`CATALOG_INSTALL_SCRIPT: ${key}`);
    if (!pkg.resolved?.startsWith(`${OFFICIAL_REGISTRY}/`) || !/^sha512-[a-zA-Z0-9+/]{86}==$/.test(pkg.integrity ?? ''))
      throw Error(`CATALOG_SOURCE: ${key}`);
    selected.add(key);
    for (const name of new Set([...Object.keys(pkg.dependencies ?? {}), ...Object.keys(pkg.optionalDependencies ?? {})])) {
      let parent = key, target: string | undefined;
      while (true) {
        const candidate = parent ? `${parent}/node_modules/${name}` : `node_modules/${name}`;
        if (lock.packages[candidate]) { target = candidate; break; }
        if (!parent) throw Error(`CATALOG_UNRESOLVED: ${key} -> ${name}`);
        const index = parent.lastIndexOf('/node_modules/');
        parent = index === -1 ? '' : parent.slice(0, index);
      }
      visit(target, Object.hasOwn(pkg.optionalDependencies ?? {}, name));
    }
  };
  visit('node_modules/@deveco/deveco-cli');
  for (const name of OPTIONAL_ROOTS) if (lock.packages[`node_modules/${name}`]) visit(`node_modules/${name}`);
  return [...selected].sort().map(key => {
    const pkg = lock.packages[key]!;
    return {
      path: key,
      version: String(pkg.version),
      url: String(pkg.resolved),
      integrity: String(pkg.integrity),
      file: createHash('sha256').update(String(pkg.integrity)).digest('hex') + '.tgz',
      license: pkg.license ?? 'SEE PACKAGE LICENSE'
    };
  });
}

/** Build a platform catalog from an npm lockfile. The lock is generated from the official registry only. */
export function catalogFromLock(lock: Lockfile, options: { resolvedAt?: string; platforms?: readonly string[] } = {}): Catalog {
  if (lock.lockfileVersion !== 3 || !lock.packages || typeof lock.packages !== 'object')
    throw Error('CATALOG_LOCK_VERSION');
  const cli = lock.packages['node_modules/@deveco/deveco-cli'];
  if (!cli?.version) throw Error('CATALOG_CLI_MISSING');
  const knowledgebase = lock.packages['node_modules/@deveco/deveco-cli-knowledgebase'];
  const platforms = options.platforms ?? SUPPORTED_PLATFORMS;
  const values: Record<string, CatalogPackage[]> = {};
  for (const platform of platforms) values[platform] = selectedPackages(lock, platform);
  return {
    schemaVersion: 1,
    registry: OFFICIAL_REGISTRY,
    resolvedAt: options.resolvedAt ?? new Date().toISOString(),
    cliVersion: cli.version,
    knowledgebaseVersion: knowledgebase?.version ?? null,
    platforms: values
  };
}

/** Compare simple semver strings used by the DevEco CLI; prereleases sort before their release. */
export function compareVersions(left: string, right: string): number {
  const parse = (value: string) => {
    const [core, prerelease] = value.replace(/^v/, '').split('-', 2);
    const numbers = core.split('.').map(part => Number(part));
    return { numbers: numbers.length === 3 && numbers.every(Number.isSafeInteger) ? numbers : [0, 0, 0], prerelease };
  };
  const a = parse(left), b = parse(right);
  for (let i = 0; i < 3; i++) if (a.numbers[i] !== b.numbers[i]) return a.numbers[i]! - b.numbers[i]!;
  if (a.prerelease === b.prerelease) return 0;
  if (!a.prerelease) return 1;
  if (!b.prerelease) return -1;
  return a.prerelease.localeCompare(b.prerelease);
}
