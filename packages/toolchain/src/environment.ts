import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import packages from './deveco-packages.json' with { type: 'json' };
import node from './node-release.json' with { type: 'json' };
import { ProcessRunner } from './process/runner.js';
import { extractPackage, safeRelative, sha256 } from './archive.js';
import { absent, directory, readFile, verifyFiles, atomic, lease } from './environment-files.js';

export interface PackageArchive { path: string; version: string; url: string; integrity: string; file: string; license: string }
export interface EnvironmentPlan {
  schemaVersion: 1; platform: string; target: string; identity: string; before: string;
  node: { version: string; file: string; url: string; hash: string };
  packages: PackageArchive[]; source: 'official-fixed-release'; scope: string[];
}
export interface ManagedEnvironment {
  root: string; identity: string; node: string; cli: string; files: Record<string, string>;
}
const platformKey = () => `${process.platform}-${process.arch}`;
const MAX_ARCHIVE = 256 * 1024 * 1024;

/** Fixed-source, no-npm installer. Files are staged and verified before a single active-pointer commit. */
export class EnvironmentInstaller {
  readonly home: string;
  private readonly runner = new ProcessRunner();
  constructor(options: { home?: string } = {}) { this.home = path.resolve(options.home ?? os.homedir()); }
  close(): Promise<void> { return this.runner.close(); }
  private async folder(create = false) { return directory(this.home, ['.quallens', 'toolchains', platformKey()], create); }
  private async state(): Promise<Buffer | null> {
    try { return await readFile(path.join(await this.folder(), 'active.json'), 8192); }
    catch (error) { if (absent(error)) return null; throw error; }
  }
  async preview(): Promise<EnvironmentPlan> {
    const platform = platformKey();
    if (!packages.platforms.includes(platform) || !(platform in node.platforms)) throw Error('ENVIRONMENT_PLATFORM_UNSUPPORTED');
    const name = `node-v${node.version}-${platform}.tar.gz`, before = sha256(await this.state() ?? '');
    const value: EnvironmentPlan = { schemaVersion: 1, platform,
      target: path.join(await fs.realpath(this.home), '.quallens/toolchains', platform),
      identity: '', before, node: { version: node.version, file: name,
        url: `https://nodejs.org/dist/v${node.version}/${name}`, hash: node.platforms[platform as keyof typeof node.platforms] },
      packages: packages.packages, source: 'official-fixed-release',
      scope: ['Node 22.22.0', 'DevEco CLI 1.3.5 + 完整依赖', 'DevEco knowledgebase 1.3.5',
        '仅用户级受管目录；保留旧版本，不修改PATH、全局npm、Studio、SDK或工程依赖；不包含模型、签名、设备和镜像'] };
    value.identity = sha256(JSON.stringify(value));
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
    if (sha256(raw) !== pointer.receipt || receipt.schemaVersion !== 1 || receipt.platform !== platformKey() ||
      receipt.catalog !== sha256(JSON.stringify(packages)) || typeof receipt.files !== 'object' ||
      !receipt.files['node/bin/node'] || !receipt.files['node_modules/@deveco/deveco-cli/cli.js'])
      throw Error('ENVIRONMENT_RECEIPT');
    const entries = Object.entries(receipt.files) as [string, string][];
    if (entries.length > 50000) throw Error('ENVIRONMENT_RECEIPT');
    for (const [name, hash] of entries) {
      signal?.throwIfAborted(); safeRelative(name);
      if (!/^[a-f0-9]{64}$/.test(hash)) throw Error('ENVIRONMENT_CORRUPT');
    }
    await verifyFiles(root, receipt.files, signal);
    return { root, identity: pointer.receipt, node: path.join(root, 'node/bin/node'),
      cli: path.join(root, 'node_modules/@deveco/deveco-cli/cli.js'), files: receipt.files };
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
  /** Offline output contains original pinned archives and licenses, never repackaged arbitrary code. */
  async download(destination: string, signal: AbortSignal, progress: (text: string) => void = () => {}): Promise<void> {
    const plan = await this.preview(), target = await fs.realpath(destination);
    for (const spec of [plan.node, ...plan.packages]) {
      progress(`下载 ${spec.file}`);
      const file = path.join(target, spec.file);
      if (await fs.lstat(file).then(() => true, error => { if (absent(error)) return false; throw error; })) {
        await this.archive(spec, signal, target); continue;
      }
      const bytes = await this.archive(spec, signal);
      await fs.writeFile(file, bytes, { flag: 'wx', mode: 0o600 });
    }
  }
  async install(plan: EnvironmentPlan, signal: AbortSignal, offline?: string,
    progress: (text: string) => void = () => {}): Promise<ManagedEnvironment> {
    signal.throwIfAborted();
    if ((await this.preview()).identity !== plan.identity || JSON.stringify(await this.preview()) !== JSON.stringify(plan))
      throw Error('ENVIRONMENT_STALE');
    const folder = await this.folder(true), release = await lease(folder);
    let stage: string | undefined, committed = false;
    try {
      if ((await this.preview()).identity !== plan.identity) throw Error('ENVIRONMENT_STALE');
      const disk = await fs.statfs(folder);
      if (disk.bavail * disk.bsize < 2 * 1024 ** 3) throw Error('ENVIRONMENT_SPACE: 需要至少2GiB可用空间');
      if ((await fs.readdir(folder)).filter(name => name.startsWith('.stage-')).length >= 8)
        throw Error('ENVIRONMENT_STAGES: 请检查上次中断保留的暂存目录');
      stage = await fs.mkdtemp(path.join(folder, '.stage-'));
      const files: Record<string, string> = {};
      const merge = (prefix: string, data: Record<string, string>) => {
        for (const [name, hash] of Object.entries(data)) files[`${prefix}/${name}`] = hash;
      };
      progress(`准备 Node ${plan.node.version}`);
      merge('node', await extractPackage(await this.archive(plan.node, signal, offline),
        await directory(stage, ['node'], true), plan.node.file.slice(0, -7), signal, undefined, ['bin/node', 'LICENSE']));
      for (const [i, pkg] of plan.packages.entries()) {
        progress(`准备 ${i + 1}/${plan.packages.length} · ${pkg.path} ${pkg.version}`);
        merge(pkg.path, await extractPackage(await this.archive(pkg, signal, offline),
          await directory(stage, safeRelative(pkg.path).split('/'), true), 'package', signal));
      }
      progress('验证 Node、CLI、完整文档包与依赖入口');
      const executable = path.join(stage, 'node/bin/node'), cli = path.join(stage, 'node_modules/@deveco/deveco-cli/cli.js');
      for (const [args, expected] of [[['--version'], `v${plan.node.version}`], [[cli, '--version'], '1.3.5']] as [string[], string][]) {
        const result = await this.runner.run({ executable, args, cwd: stage, timeoutMs: 15000, outputLimit: 8192 }, signal);
        if (result.status !== 'completed' || result.stdout.trim() !== expected) throw Error('ENVIRONMENT_SELF_TEST');
      }
      const kb = 'node_modules/@deveco/deveco-cli-knowledgebase/';
      for (const name of ['package.json', 'dist/engine/index.js', 'docs.zip', 'index.zip'])
        if (!files[kb + name]) throw Error('ENVIRONMENT_DOCS_INCOMPLETE');
      const docs = await this.runner.run({ executable, args: [cli, 'docs', 'catalog', '--format', 'json'], cwd: stage,
        env: { DEVECO_CLI_DATA_DIR: path.join(stage, '.verify-docs') }, timeoutMs: 90000, outputLimit: 1024 * 1024 }, signal);
      if (docs.status !== 'completed' || !docs.stdout.includes('{')) throw Error('ENVIRONMENT_DOCS_SELF_TEST');
      await fs.rm(path.join(stage, '.verify-docs'), { recursive: true, force: true });
      await verifyFiles(stage, files, signal);
      const receipt = JSON.stringify({ schemaVersion: 1, platform: plan.platform,
        catalog: sha256(JSON.stringify(packages)), files });
      await fs.writeFile(path.join(stage, 'receipt.json'), receipt, { flag: 'wx', mode: 0o600 });
      signal.throwIfAborted();
      if ((await this.preview()).identity !== plan.identity) throw Error('ENVIRONMENT_STALE');
      const id = randomUUID(), final = path.join(folder, id);
      await fs.rename(stage, final); stage = undefined;
      signal.throwIfAborted();
      await atomic(path.join(folder, 'active.json'), JSON.stringify({ schemaVersion: 1, release: id, receipt: sha256(receipt) }));
      committed = true;
      progress('依赖安装完成；SDK、设备和工程构建状态需分别检测');
      return { root: final, identity: sha256(receipt), node: path.join(final, 'node/bin/node'),
        cli: path.join(final, 'node_modules/@deveco/deveco-cli/cli.js'), files };
    } finally {
      try { if (stage && !committed) await fs.rm(stage, { recursive: true, force: true }); }
      finally { await release(); }
    }
  }
}
