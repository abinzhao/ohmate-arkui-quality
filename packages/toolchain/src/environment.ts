import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import node from './node-release.json' with { type: 'json' };
import verified from './deveco-packages.json' with { type: 'json' };
import { ProcessRunner } from './process/runner.js';
import { extractPackage, extractZip, safeRelative, sha256 } from './archive.js';
import { absent, directory, readFile, verifyFiles, atomic, lease } from './environment-files.js';
import { compareVersions, OFFICIAL_REGISTRY, SUPPORTED_PLATFORMS, type Catalog, type CatalogPackage } from './catalog.js';
import { resolveCatalog } from './registry.js';
import { nodeRelative } from './platform.js';

export type PackageArchive = CatalogPackage;
export interface EnvironmentPlan {
  schemaVersion: 2;
  platform: string;
  target: string;
  identity: string;
  before: string;
  source: 'official-registry' | 'offline-snapshot';
  selection: 'verified-stable' | 'explicit-version' | 'offline-snapshot';
  registry: string;
  resolvedAt: string;
  catalogHash: string;
  cli: { name: string; version: string; integrity: string; tarball: string };
  knowledgebase: { name: string; version: string; integrity: string; tarball: string } | null;
  node: { version: string; file: string; url: string; hash: string };
  packages: PackageArchive[];
  scope: string[];
}
export interface ManagedEnvironment {
  root: string;
  identity: string;
  node: string;
  cli: string;
  files: Record<string, string>;
  cliVersion: string;
  knowledgebaseVersion: string | null;
}
export interface EnvironmentStatus {
  schemaVersion: 1;
  installed: { cliVersion: string; knowledgebaseVersion: string | null; root: string; identity: string } | null;
  latest: { version: string; checkedAt: string } | null;
  updateAvailable: boolean;
  error: string | null;
}
export interface PreviewOptions { version?: string; offline?: string }
const platformKey = () => `${process.platform}-${process.arch}`;
const MAX_ARCHIVE = 256 * 1024 * 1024;

function packageOf(packages: PackageArchive[], name: string): PackageArchive | undefined {
  return packages.find(item => item.path === `node_modules/${name}`);
}

/** Use the reviewed dependency closure shared with the offline distribution. npm tags can change independently. */
function verifiedCatalog(): Catalog {
  const cli = packageOf(verified.packages, '@deveco/deveco-cli');
  if (!cli || !/^\d+\.\d+\.\d+$/.test(cli.version)) throw Error('ENVIRONMENT_STABLE_CATALOG');
  return { schemaVersion: 1, registry: OFFICIAL_REGISTRY, resolvedAt: new Date().toISOString(),
    cliVersion: cli.version,
    knowledgebaseVersion: packageOf(verified.packages, '@deveco/deveco-cli-knowledgebase')?.version ?? null,
    platforms: Object.fromEntries(verified.platforms.map(platform => [platform, verified.packages])) };
}

function catalogHashOf(catalog: Catalog, platform: string): string {
  return sha256(JSON.stringify({ cliVersion: catalog.cliVersion, knowledgebaseVersion: catalog.knowledgebaseVersion,
    packages: catalog.platforms[platform] ?? [] }));
}

function validateOfflineCatalog(value: Catalog): void {
  if (value.schemaVersion !== 1 || value.registry !== OFFICIAL_REGISTRY || !value.platforms || typeof value.platforms !== 'object' ||
    typeof value.cliVersion !== 'string' || !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(value.cliVersion))
    throw Error('OFFLINE_CATALOG_INVALID');
}

/** Registry-backed installer. The resolved version is fixed in the receipt before activation. */
export class EnvironmentInstaller {
  readonly home: string;
  readonly registry: string;
  private readonly runner: ProcessRunner;
  private readonly ownsRunner: boolean;
  constructor(options: { home?: string; registry?: string; runner?: ProcessRunner } = {}) {
    this.home = path.resolve(options.home ?? os.homedir());
    this.registry = options.registry ?? OFFICIAL_REGISTRY;
    this.runner = options.runner ?? new ProcessRunner();
    this.ownsRunner = !options.runner;
  }
  close(): Promise<void> { return this.ownsRunner ? this.runner.close() : Promise.resolve(); }
  private resolveOptions(signal: AbortSignal) {
    return { signal, registry: this.registry, node: process.execPath, runner: this.runner };
  }
  private async folder(create = false) { return directory(this.home, ['.quallens', 'toolchains', platformKey()], create); }
  private async state(): Promise<Buffer | null> {
    try { return await readFile(path.join(await this.folder(), 'active.json'), 8192); }
    catch (error) { if (absent(error)) return null; throw error; }
  }
  async status(signal: AbortSignal): Promise<EnvironmentStatus> {
    const active = await this.active(signal);
    signal.throwIfAborted();
    const catalog = verifiedCatalog();
    // Keep the JSON field for existing consumers; it describes the managed recommendation.
    const latest = { version: catalog.cliVersion, checkedAt: catalog.resolvedAt };
    const installed = active ? { cliVersion: active.cliVersion, knowledgebaseVersion: active.knowledgebaseVersion,
      root: active.root, identity: active.identity } : null;
    return { schemaVersion: 1, installed, latest,
      updateAvailable: Boolean(installed && compareVersions(installed.cliVersion, latest.version) < 0), error: null };
  }
  async preview(options: PreviewOptions = {}, signal?: AbortSignal): Promise<EnvironmentPlan> {
    const platform = platformKey();
    if (!SUPPORTED_PLATFORMS.includes(platform as (typeof SUPPORTED_PLATFORMS)[number]) || !(platform in node.platforms))
      throw Error('ENVIRONMENT_PLATFORM_UNSUPPORTED');
    const abort = signal ?? new AbortController().signal;
    abort.throwIfAborted();
    const selection = options.offline ? 'offline-snapshot' : options.version ? 'explicit-version' : 'verified-stable';
    let catalog: Catalog;
    if (options.offline) {
      const root = await fs.realpath(options.offline);
      let raw: Buffer;
      try { raw = await readFile(path.join(root, 'dependency-catalog.json'), 4 * 1024 * 1024); }
      catch (error) { if (absent(error)) throw Error('OFFLINE_MISSING: dependency-catalog.json'); throw error; }
      catalog = JSON.parse(raw.toString()) as Catalog;
      validateOfflineCatalog(catalog);
    } else {
      catalog = options.version ? await resolveCatalog(options.version, this.resolveOptions(abort)) : verifiedCatalog();
    }
    const packages = catalog.platforms[platform];
    if (!packages?.length) throw Error('ENVIRONMENT_PACKAGE_SET');
    const cli = packageOf(packages, '@deveco/deveco-cli');
    const knowledgebase = packageOf(packages, '@deveco/deveco-cli-knowledgebase') ?? null;
    if (!cli) throw Error('ENVIRONMENT_CLI_MISSING');
    const name = platform.startsWith('win32') ? `node-v${node.version}-${platform}.zip` :
      `node-v${node.version}-${platform}.tar.gz`, before = sha256(await this.state() ?? '');
    const value: EnvironmentPlan = {
      schemaVersion: 2, platform,
      target: path.join(await fs.realpath(this.home), '.quallens/toolchains', platform),
      identity: '', before,
      source: options.offline ? 'offline-snapshot' : 'official-registry',
      selection,
      registry: catalog.registry, resolvedAt: catalog.resolvedAt, catalogHash: catalogHashOf(catalog, platform),
      cli: { name: cli.path.split('/').pop()!, version: cli.version, integrity: cli.integrity, tarball: cli.url },
      knowledgebase: knowledgebase ? { name: knowledgebase.path.split('/').pop()!, version: knowledgebase.version,
        integrity: knowledgebase.integrity, tarball: knowledgebase.url } : null,
      node: { version: node.version, file: name, url: `https://nodejs.org/dist/v${node.version}/${name}`,
        hash: node.platforms[platform as keyof typeof node.platforms] },
      packages,
      scope: [`Node ${node.version}`, `DevEco CLI ${cli.version}`,
        knowledgebase ? `DevEco knowledgebase ${knowledgebase.version}` : 'DevEco knowledgebase 未包含',
        selection === 'offline-snapshot' ? '离线快照；安装时不联网解析版本' :
          selection === 'verified-stable' ? 'QualLens 已验证的稳定版本及依赖；仅从官方 npm 获取固定归档' :
            '用户显式指定的官方 npm 版本；未纳入默认稳定通道',
        '仅用户级受管目录；保留旧版本，不修改PATH、全局npm、Studio、SDK或工程依赖；不包含模型、签名、设备和镜像']
    };
    value.identity = sha256(JSON.stringify({ platform: value.platform, target: value.target,
      selection: value.selection, registry: value.registry, catalogHash: value.catalogHash, cli: value.cli, knowledgebase: value.knowledgebase,
      node: value.node, packages: value.packages }));
    return value;
  }
  async active(signal?: AbortSignal): Promise<ManagedEnvironment | null> {
    const state = await this.state();
    if (!state) return null;
    const pointer = JSON.parse(state.toString());
    if (pointer.schemaVersion !== 1 || !/^[a-f0-9-]{36}$/.test(pointer.release) || !/^[a-f0-9]{64}$/.test(pointer.receipt))
      throw Error('ENVIRONMENT_STATE');
    const root = await directory(await this.folder(), [pointer.release]);
    const raw = await readFile(path.join(root, 'receipt.json')), receipt = JSON.parse(raw.toString());
    const nodePath = nodeRelative(process.platform);
    if (sha256(raw) !== pointer.receipt || ![1, 2].includes(receipt.schemaVersion) || receipt.platform !== platformKey() ||
      typeof receipt.files !== 'object' || !receipt.files[nodePath] ||
      !receipt.files['node_modules/@deveco/deveco-cli/cli.js']) throw Error('ENVIRONMENT_RECEIPT');
    const entries = Object.entries(receipt.files) as [string, string][];
    if (entries.length > 50000) throw Error('ENVIRONMENT_RECEIPT');
    for (const [name, hash] of entries) {
      signal?.throwIfAborted(); safeRelative(name);
      if (!/^[a-f0-9]{64}$/.test(hash)) throw Error('ENVIRONMENT_CORRUPT');
    }
    await verifyFiles(root, receipt.files, signal);
    const cliVersion = typeof receipt.cliVersion === 'string' ? receipt.cliVersion :
      JSON.parse((await readFile(path.join(root, 'node_modules/@deveco/deveco-cli/package.json'), 65536)).toString()).version;
    let knowledgebaseVersion = typeof receipt.knowledgebaseVersion === 'string' ? receipt.knowledgebaseVersion : null;
    if (knowledgebaseVersion === null) {
      try {
        knowledgebaseVersion = JSON.parse((await readFile(path.join(root, 'node_modules/@deveco/deveco-cli-knowledgebase/package.json'), 65536)).toString()).version;
      } catch { knowledgebaseVersion = null; }
    }
    if (typeof cliVersion !== 'string') throw Error('ENVIRONMENT_RECEIPT');
    return { root, identity: pointer.receipt, node: path.join(root, nodePath),
      cli: path.join(root, 'node_modules/@deveco/deveco-cli/cli.js'), files: receipt.files, cliVersion, knowledgebaseVersion };
  }
  private async archive(spec: { file: string; url: string; integrity?: string; hash?: string }, signal: AbortSignal,
    offline?: string): Promise<Buffer> {
    signal.throwIfAborted();
    let bytes: Buffer;
    if (offline) {
      try { bytes = await readFile(path.join(await fs.realpath(offline), safeRelative(spec.file)), MAX_ARCHIVE); }
      catch (error) { if (absent(error)) throw Error(`OFFLINE_MISSING: ${spec.file}`); throw error; }
    } else {
      const url = new URL(spec.url);
      if (url.protocol !== 'https:' || !['nodejs.org', 'registry.npmjs.org'].includes(url.hostname) ||
        url.port || url.username || url.password) throw Error('ENVIRONMENT_SOURCE');
      const response = await fetch(url, { redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(120000)]) });
      if (!response.ok || !response.body) throw Error(`DOWNLOAD_HTTP_${response.status}: ${spec.file}`);
      if (Number(response.headers.get('content-length')) > MAX_ARCHIVE) {
        await response.body.cancel(); throw Error('DOWNLOAD_LIMIT');
      }
      const chunks: Buffer[] = []; let total = 0;
      for await (const chunk of response.body) {
        signal.throwIfAborted(); total += chunk.length;
        if (total > MAX_ARCHIVE) throw Error('DOWNLOAD_LIMIT');
        chunks.push(Buffer.from(chunk));
      }
      bytes = Buffer.concat(chunks);
    }
    const valid = spec.hash ? sha256(bytes) === spec.hash :
      `sha512-${createHash('sha512').update(bytes).digest('base64')}` === spec.integrity;
    if (!valid) throw Error(`INTEGRITY_MISMATCH: ${spec.file}`);
    return bytes;
  }
  /** Offline output contains the resolved catalog and original archives; no lifecycle code is executed. */
  async download(destination: string, signal: AbortSignal, progress: (text: string) => void = () => {},
    approved?: EnvironmentPlan): Promise<void> {
    const plan = approved ? await this.recheck(approved, signal) : await this.preview({}, signal);
    const target = await fs.realpath(destination);
    for (const spec of [plan.node, ...plan.packages]) {
      progress(`下载 ${spec.file}`);
      const file = path.join(target, spec.file);
      if (await fs.lstat(file).then(() => true, error => { if (absent(error)) return false; throw error; })) {
        await this.archive(spec, signal, target); continue;
      }
      const bytes = await this.archive(spec, signal);
      await fs.writeFile(file, bytes, { flag: 'wx', mode: 0o600 });
    }
    const catalog: Catalog = { schemaVersion: 1, registry: plan.registry, resolvedAt: plan.resolvedAt,
      cliVersion: plan.cli.version, knowledgebaseVersion: plan.knowledgebase?.version ?? null,
      platforms: { [plan.platform]: plan.packages } };
    await fs.writeFile(path.join(target, 'dependency-catalog.json'), JSON.stringify(catalog, null, 2) + '\n', { mode: 0o600 });
  }
  private async recheck(plan: EnvironmentPlan, signal: AbortSignal, offline?: string): Promise<EnvironmentPlan> {
    const current = await this.preview({ version: plan.selection === 'explicit-version' ? plan.cli.version : undefined, offline }, signal);
    if (current.identity !== plan.identity) throw Error('ENVIRONMENT_STALE');
    return current;
  }
  async install(plan: EnvironmentPlan, signal: AbortSignal, offline?: string,
    progress: (text: string) => void = () => {}): Promise<ManagedEnvironment> {
    signal.throwIfAborted();
    plan = await this.recheck(plan, signal, offline);
    const folder = await this.folder(true), release = await lease(folder);
    let stage: string | undefined, committed = false;
    try {
      const disk = await fs.statfs(folder).catch(() => undefined);
      if (disk && disk.bavail * disk.bsize < 2 * 1024 ** 3) throw Error('ENVIRONMENT_SPACE: 需要至少2GiB可用空间');
      if ((await fs.readdir(folder)).filter(name => name.startsWith('.stage-')).length >= 8)
        throw Error('ENVIRONMENT_STAGES: 请检查上次中断保留的暂存目录');
      stage = await fs.mkdtemp(path.join(folder, '.stage-'));
      const files: Record<string, string> = {};
      const merge = (prefix: string, data: Record<string, string>) => {
        for (const [name, hash] of Object.entries(data)) files[`${prefix}/${name}`] = hash;
      };
      progress(`准备 Node ${plan.node.version}`);
      const nodeBytes = await this.archive(plan.node, signal, offline);
      if (plan.platform.startsWith('win32')) {
        merge('node', await extractZip(nodeBytes, await directory(stage, ['node'], true),
          `node-v${plan.node.version}-${plan.platform}`, signal, undefined, ['node.exe', 'LICENSE']));
      } else {
        merge('node', await extractPackage(nodeBytes, await directory(stage, ['node'], true),
          plan.node.file.slice(0, -7), signal, undefined, ['bin/node', 'LICENSE']));
      }
      for (const [i, pkg] of plan.packages.entries()) {
        progress(`准备 ${i + 1}/${plan.packages.length} · ${pkg.path} ${pkg.version}`);
        merge(pkg.path, await extractPackage(await this.archive(pkg, signal, offline),
          await directory(stage, safeRelative(pkg.path).split('/'), true), 'package', signal));
      }
      progress('验证 Node、CLI、文档包与依赖入口');
      const executable = path.join(stage, plan.platform.startsWith('win32') ? 'node/node.exe' : 'node/bin/node');
      const cli = path.join(stage, 'node_modules/@deveco/deveco-cli/cli.js');
      for (const [args, expected] of [[['--version'], `v${plan.node.version}`], [[cli, '--version'], plan.cli.version]] as [string[], string][]) {
        const result = await this.runner.run({ executable, args, cwd: stage, timeoutMs: 15000, outputLimit: 8192 }, signal);
        if (result.status !== 'completed' || result.stdout.trim() !== expected) throw Error('ENVIRONMENT_SELF_TEST');
      }
      if (plan.knowledgebase) {
        const kb = 'node_modules/@deveco/deveco-cli-knowledgebase/';
        for (const name of ['package.json', 'dist/engine/index.js', 'docs.zip', 'index.zip'])
          if (!files[kb + name]) throw Error('ENVIRONMENT_DOCS_INCOMPLETE');
        const docs = await this.runner.run({ executable, args: [cli, 'docs', 'catalog', '--format', 'json'], cwd: stage,
          env: { DEVECO_CLI_DATA_DIR: path.join(stage, '.verify-docs') }, timeoutMs: 90000, outputLimit: 1024 * 1024 }, signal);
        if (docs.status !== 'completed' || !docs.stdout.includes('{')) throw Error('ENVIRONMENT_DOCS_SELF_TEST');
        await fs.rm(path.join(stage, '.verify-docs'), { recursive: true, force: true });
      }
      await verifyFiles(stage, files, signal);
      const receipt = JSON.stringify({ schemaVersion: 2, platform: plan.platform, cliVersion: plan.cli.version,
        knowledgebaseVersion: plan.knowledgebase?.version ?? null, resolvedAt: plan.resolvedAt, registry: plan.registry, selection: plan.selection,
        catalog: plan.catalogHash, files });
      await fs.writeFile(path.join(stage, 'receipt.json'), receipt, { flag: 'wx', mode: 0o600 });
      signal.throwIfAborted();
      await this.recheck(plan, signal, offline);
      const id = randomUUID(), final = path.join(folder, id);
      await fs.rename(stage, final); stage = undefined;
      signal.throwIfAborted();
      await atomic(path.join(folder, 'active.json'), JSON.stringify({ schemaVersion: 1, release: id, receipt: sha256(receipt) }));
      committed = true;
      progress('依赖安装完成；SDK、设备和工程构建状态需分别检测');
      return { root: final, identity: sha256(receipt), node: path.join(final, plan.platform.startsWith('win32') ? 'node/node.exe' : 'node/bin/node'),
        cli: path.join(final, 'node_modules/@deveco/deveco-cli/cli.js'), files,
        cliVersion: plan.cli.version, knowledgebaseVersion: plan.knowledgebase?.version ?? null };
    } finally {
      try { if (stage && !committed) await fs.rm(stage, { recursive: true, force: true }); }
      finally { await release(); }
    }
  }
}
