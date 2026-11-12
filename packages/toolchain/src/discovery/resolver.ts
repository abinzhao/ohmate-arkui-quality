import fs from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import path from 'node:path';
import os from 'node:os';
import { stableHash } from '@quallens/contracts';
import { ProcessRunner, type ProcessResult, type ProcessCommand } from '../process/runner.js';
import { EnvironmentInstaller } from '../environment.js';
import { compareVersions } from '../catalog.js';

export type ToolName = 'node' | 'cli' | 'java' | 'ohpm' | 'hvigor' | 'hdc' | 'emulator';
export interface FileIdentity { path: string; realPath: string; hash: string }
export interface ToolIdentity extends FileIdentity {
  version: string; source: 'explicit' | 'managed' | 'studio' | 'clt' | 'path' | 'runtime'; files: FileIdentity[];
  versionSource: 'command' | 'metadata' | 'unavailable';
}
export interface ToolchainSnapshot {
  schemaVersion: 1; identity: string; tools: Partial<Record<ToolName, ToolIdentity>>;
  home: string | null; kind: 'studio' | 'clt' | 'none'; sdk: string | null;
  metadata: FileIdentity[]; missing: string[];
  managed?: { home: string; root: string; identity: string };
}
export interface ToolchainOptions { node?: string; cli?: string; studio?: string; clt?: string; sdk?: string; managedHome?: string }
const exists = (file: string) => fs.stat(file).then(stat => stat.isFile(), () => false);
export async function fileIdentity(file: string): Promise<FileIdentity> {
  const realPath = await fs.realpath(file), stat = await fs.stat(realPath);
  if (!stat.isFile() || stat.size > 256 * 1024 * 1024) throw Error('TOOL_FILE');
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(realPath)) hash.update(chunk);
  return { path: file, realPath, hash: hash.digest('hex') };
}
export type Capability = 'device.list' | 'emulator.list' | 'emulator.start' | 'emulator.stop' | 'log' | 'log.parse' |
  'log.crash' | 'log.stack' | 'docs.search' | 'docs.read' | 'docs.catalog' | 'create' | 'check.arkts' | 'check.lint' |
  'check.compat' | 'ui.layout' | 'ui.find' | 'ui.click' | 'ui.screenshot' | 'ui.screenrecord' | 'plugin';
export interface CapabilityResult { available: boolean; command: string[]; flags: string[]; helpHash: string; reason?: string }
const capabilities: Record<Capability, { command: string[]; flags: string[] }> = {
  'device.list': { command: ['device', 'list'], flags: ['--format'] },
  'emulator.list': { command: ['emulator', 'list'], flags: ['--format'] },
  'emulator.start': { command: ['emulator', 'start'], flags: [] },
  'emulator.stop': { command: ['emulator', 'stop'], flags: [] },
  log: { command: ['log'], flags: ['--device', '--tail', '--level', '--bundle-name', '--from', '--to'] },
  'log.parse': { command: ['log'], flags: ['--path', '--stack'] },
  'log.crash': { command: ['log'], flags: ['--crash', '--path', '--format'] },
  'log.stack': { command: ['log'], flags: ['--stack', '--path', '--format', '--limit'] },
  'docs.search': { command: ['docs', 'search'], flags: ['--format', '--limit'] },
  'docs.read': { command: ['docs', 'read'], flags: [] },
  'docs.catalog': { command: ['docs', 'catalog'], flags: ['--format'] },
  create: { command: ['create'], flags: ['--project-path', '--app-name', '--bundle-name', '--api-level'] },
  'check.arkts': { command: ['check', 'arkts'], flags: [] },
  'check.lint': { command: ['check', 'lint'], flags: ['--format', '--product'] },
  'check.compat': { command: ['check', 'compat'], flags: ['--source-version', '--target-version', '--format'] },
  'ui.layout': { command: ['ui', 'layout'], flags: ['--format', '--mode', '--depth'] },
  'ui.find': { command: ['ui', 'find'], flags: ['--format', '--timeout'] },
  'ui.click': { command: ['ui', 'click'], flags: ['--device', '--id', '--selector'] },
  'ui.screenshot': { command: ['ui', 'screenshot'], flags: ['--device', '--path'] },
  'ui.screenrecord': { command: ['ui', 'screenrecord', 'start'], flags: ['--device', '--path'] },
  plugin: { command: ['plugin'], flags: [] }
};
/** Capability probes are read-only, bounded and cached by executable + metadata identity, never version ordering. */
export class ToolchainResolver {
  private readonly cache = new Map<string, CapabilityResult>();
  constructor(readonly runner: ProcessRunner, private readonly options: ToolchainOptions = {}) {}
  async discover(signal: AbortSignal): Promise<ToolchainSnapshot> {
    const snapshot: ToolchainSnapshot = { schemaVersion: 1, identity: '', tools: {}, home: null, kind: 'none',
      sdk: null, metadata: [], missing: [] };
    const studio = this.options.studio ?? process.env.DEVECO_CLI_STUDIO_PATH ?? process.env.DEVECO_HOME;
    const clt = this.options.clt ?? process.env.DEVECO_CLI_CLT_PATH;
    const homes = studio ? [{ dir: studio, kind: 'studio' as const, explicit: true }] :
      clt ? [{ dir: clt, kind: 'clt' as const, explicit: true }] :
      studio === '' || clt === '' ? [] : ['/Applications/DevEco-Studio.app', path.join(os.homedir(), 'Applications/DevEco-Studio.app')]
        .map(dir => ({ dir, kind: 'studio' as const, explicit: false }));
    for (const home of homes) {
      const dir = await exists(path.join(home.dir, 'Contents/tools/hvigor/bin/hvigorw.js')) ? path.join(home.dir, 'Contents') : home.dir;
      if (!await exists(path.join(dir, 'tools/hvigor/bin/hvigorw.js')) && !await exists(path.join(dir, 'hvigor/bin/hvigorw.js'))) {
        if (home.explicit) throw Error('EXPLICIT_TOOL: Studio/CLT path is not a toolchain');
        continue;
      }
      snapshot.home = await fs.realpath(dir); snapshot.kind = home.kind; break;
    }
    const home = snapshot.home, prefix = home && (snapshot.kind === 'studio' ? path.join(home, 'tools') : home);
    const bin = process.platform === 'win32' ? '.exe' : '';
    const explicitNode = this.options.node ?? process.env.QUALLENS_NODE;
    const installer = new EnvironmentInstaller({ home: this.options.managedHome });
    const explicitCli = this.options.cli ?? process.env.QUALLENS_DEVECO_CLI;
    const managed = explicitNode && explicitCli ? null : await installer.active(signal);
    const nodeCandidates = explicitNode ? [explicitNode] : managed ? [managed.node] : [process.execPath,
      ...(prefix ? [path.join(prefix, `node/bin/node${bin}`)] : [])];
    const node = await this.locate('node', nodeCandidates, explicitNode ? 'explicit' : managed ? 'managed' : 'runtime', signal);
    if (!node || Number(/^v(\d+)\./.exec(node.version)?.[1] ?? 0) < 22) throw Error('EXPLICIT_TOOL: Node 22+ required');
    snapshot.tools.node = node;
    let cli: ToolIdentity | undefined;
    if (explicitCli) cli = await this.locate('cli', [explicitCli], 'explicit', signal, node);
    else {
      // Managed and PATH installations are both user-visible. Use the newest verified executable,
      // while keeping a managed version preferred when versions tie.
      const candidates: { path: string; source: 'managed' | 'path' }[] = [];
      if (managed) candidates.push({ path: managed.cli, source: 'managed' });
      for (const dir of (process.env.PATH ?? '').split(path.delimiter).filter(Boolean).slice(0, 32))
        candidates.push({ path: path.join(dir, 'devecocli'), source: 'path' });
      const located: ToolIdentity[] = [];
      for (const candidate of candidates) {
        try {
          const tool = await this.locate('cli', [candidate.path], candidate.source, signal, node);
          if (tool) located.push(tool);
        } catch { /* missing or unverifiable candidates do not hide a usable one */ }
      }
      cli = located.sort((left, right) => compareVersions(right.version, left.version) ||
        (left.source === 'managed' ? -1 : right.source === 'managed' ? 1 : 0))[0];
    }
    if (managed) {
      snapshot.metadata.push(await fileIdentity(path.join(managed.root, 'receipt.json')));
      snapshot.managed = { home: installer.home, root: managed.root, identity: managed.identity };
    }
    if (cli) snapshot.tools.cli = cli; else snapshot.missing.push('devecocli unavailable');
    const sdk = this.options.sdk ?? process.env.DEVECO_SDK_HOME ?? (home ? path.join(home, 'sdk') : undefined);
    if (sdk) {
      if (await fs.stat(sdk).then(s => s.isDirectory(), () => false)) snapshot.sdk = await fs.realpath(sdk);
      else if (this.options.sdk || process.env.DEVECO_SDK_HOME) throw Error('EXPLICIT_TOOL: SDK directory missing');
    }
    const candidates: Partial<Record<ToolName, string[]>> = {
      java: home ? [path.join(home, `jbr/Contents/Home/bin/java${bin}`), path.join(home, `jbr/bin/java${bin}`)] : [],
      ohpm: prefix ? [path.join(prefix, 'ohpm/bin/pm-cli.js')] : [],
      hvigor: prefix ? [path.join(prefix, 'hvigor/bin/hvigorw.js')] : [],
      emulator: prefix ? [path.join(prefix, `emulator/Emulator${bin}`)] : [],
      hdc: snapshot.sdk ? [path.join(snapshot.sdk, `default/openharmony/toolchains/hdc${bin}`),
        path.join(snapshot.sdk, `openharmony/toolchains/hdc${bin}`)] : []
    };
    for (const [name, files] of Object.entries(candidates)) {
      const tool = await this.locate(name as ToolName, files, snapshot.kind === 'clt' ? 'clt' : 'studio', signal, node);
      if (tool) snapshot.tools[name as ToolName] = tool; else snapshot.missing.push(`${name} unavailable`);
    }
    for (const file of [home && path.join(home, 'Resources/product-info.json'), home && path.join(home, 'product-info.json'),
      prefix && path.join(prefix, 'emulator/sdk-pkg.json'),
      snapshot.sdk && path.join(snapshot.sdk, 'default/openharmony/ets/oh-uni-package.json')])
      if (file && await exists(file)) snapshot.metadata.push(await fileIdentity(file));
    snapshot.identity = stableHash({ ...snapshot, identity: undefined });
    return snapshot;
  }
  private async locate(name: ToolName, candidates: string[], source: ToolIdentity['source'], signal: AbortSignal,
    node?: ToolIdentity): Promise<ToolIdentity | undefined> {
    for (const candidate of [...new Set(candidates)]) {
      signal.throwIfAborted();
      if (!await exists(candidate)) {
        if (source === 'explicit') throw Error(`EXPLICIT_TOOL: ${name} missing`);
        continue;
      }
      const identity = await fileIdentity(candidate);
      const tool: ToolIdentity = { ...identity, source, version: 'unprobed', versionSource: 'unavailable', files: [] };
      const toolFolder = path.dirname(path.dirname(identity.realPath));
      const metadata = name === 'ohpm' ? path.join(toolFolder, 'package.json') :
        name === 'hvigor' ? path.join(toolFolder, 'hvigor/package.json') :
        name === 'emulator' ? path.join(path.dirname(identity.realPath), 'sdk-pkg.json') :
        name === 'hdc' ? path.join(path.dirname(identity.realPath), 'oh-uni-package.json') : undefined;
      if (metadata && await exists(metadata)) {
        if ((await fs.stat(metadata)).size > 65536) throw Error('TOOL_METADATA_LIMIT');
        const value = JSON.parse(await fs.readFile(metadata, 'utf8'));
        tool.version = String(value.version ?? value.data?.version ?? 'unknown');
        tool.versionSource = 'metadata';
        tool.files.push(await fileIdentity(metadata));
      }
      if (name === 'hvigor') {
        for (const relative of ['hvigor/bin/hvigor.js', 'hvigor-ohos-plugin/package.json'])
          if (await exists(path.join(toolFolder, relative))) tool.files.push(await fileIdentity(path.join(toolFolder, relative)));
      }
      if (name === 'ohpm' && await exists(path.join(toolFolder, 'lib/index.js')))
        tool.files.push(await fileIdentity(path.join(toolFolder, 'lib/index.js')));
      if (name === 'java') {
        const release = path.join(toolFolder, 'release');
        if (await exists(release)) {
          const text = await fs.readFile(release, 'utf8');
          tool.version = /^JAVA_VERSION="([^"]+)"/m.exec(text)?.[1] ?? 'unknown';
          tool.versionSource = 'metadata';
          tool.files.push(await fileIdentity(release));
        }
      }
      // The public devecocli wrapper is tiny; bind every installed implementation bundle as well.
      if (name === 'cli' && path.basename(identity.realPath) === 'cli.js') {
        const manifestFile = path.join(path.dirname(identity.realPath), 'package.json');
        if (await exists(manifestFile)) {
          if ((await fs.stat(manifestFile)).size > 65536) throw Error('TOOL_METADATA_LIMIT');
          const manifest = JSON.parse(await fs.readFile(manifestFile, 'utf8'));
          tool.files.push(await fileIdentity(manifestFile));
          if (manifest.name === '@deveco/deveco-cli') {
            const dependencies = Object.keys(manifest.optionalDependencies ?? {})
              .filter(value => /^@deveco\/deveco-cli-/.test(value));
            let bound = 0;
            for (const dependency of dependencies) {
              try {
                tool.files.push(await fileIdentity(createRequire(identity.realPath).resolve(`${dependency}/dist/cli.js`)));
                bound += 1;
              } catch { /* optional platform package may be absent */ }
            }
            if (bound === 0) throw Error('CLI_IMPLEMENTATION');
          }
        }
      }
      if (name === 'node' || name === 'cli') {
        const result = await this.runner.run({ executable: name === 'cli' && /\.(?:m?js|cjs)$/.test(identity.realPath) ?
          node!.realPath : identity.realPath, args: name === 'cli' && /\.(?:m?js|cjs)$/.test(identity.realPath) ?
            [identity.realPath, '--version'] : ['--version'], cwd: os.tmpdir(), timeoutMs: 5000, outputLimit: 8192 }, signal);
        const version = result.stdout.trim();
        if (result.status !== 'completed' || !/^v?\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(version))
          throw Error(`EXPLICIT_TOOL: ${name} version could not be verified`);
        tool.version = version;
        tool.versionSource = 'command';
      }
      return tool;
    }
    return undefined;
  }
  async verify(snapshot: ToolchainSnapshot): Promise<void> {
    if (snapshot.managed) {
      const active = await new EnvironmentInstaller({ home: snapshot.managed.home }).active();
      if (active?.identity !== snapshot.managed.identity || active?.root !== snapshot.managed.root) throw Error('TOOLCHAIN_CHANGED');
    }
    for (const file of [...Object.values(snapshot.tools).flatMap(t => [t, ...t.files]), ...snapshot.metadata]) {
      const current = await fileIdentity(file.path);
      if (current.realPath !== file.realPath || current.hash !== file.hash) throw Error('TOOLCHAIN_CHANGED');
    }
  }
  environment(snapshot: ToolchainSnapshot): NodeJS.ProcessEnv {
    const env: NodeJS.ProcessEnv = {};
    if (snapshot.tools.node) env.PATH = [path.dirname(snapshot.tools.node.realPath), process.env.PATH ?? ''].join(path.delimiter);
    if (snapshot.home) {
      env.DEVECO_HOME = snapshot.home;
      env[snapshot.kind === 'clt' ? 'DEVECO_CLI_CLT_PATH' : 'DEVECO_CLI_STUDIO_PATH'] =
        snapshot.home.endsWith('.app/Contents') ? path.dirname(snapshot.home) : snapshot.home;
    }
    if (snapshot.sdk) env.DEVECO_SDK_HOME = snapshot.sdk;
    if (snapshot.tools.java) env.JAVA_HOME = path.dirname(path.dirname(snapshot.tools.java.realPath));
    return env;
  }
  async cli(snapshot: ToolchainSnapshot, args: string[], cwd: string, signal: AbortSignal,
    limits: { timeoutMs?: number; outputLimit?: number; onOutput?: ProcessCommand['onOutput']; env?: NodeJS.ProcessEnv } = {}): Promise<ProcessResult> {
    if (!snapshot.tools.cli || !snapshot.tools.node) throw Error('CLI_UNAVAILABLE');
    const cli = snapshot.tools.cli.realPath, script = /\.(?:m?js|cjs)$/.test(cli);
    return this.runner.run({ executable: script ? snapshot.tools.node.realPath : cli, args: script ? [cli, ...args] : args,
      cwd, env: { ...this.environment(snapshot), ...limits.env }, timeoutMs: limits.timeoutMs ?? 15000, outputLimit: limits.outputLimit ?? 65536,
      onOutput: limits.onOutput }, signal);
  }
  async capability(snapshot: ToolchainSnapshot, name: Capability, signal: AbortSignal): Promise<CapabilityResult> {
    const spec = capabilities[name];
    if (!spec) throw Error('CAPABILITY_UNKNOWN');
    const key = `${snapshot.identity}:${name}`, cached = this.cache.get(key);
    if (cached) return structuredClone(cached);
    if (!snapshot.tools.cli) return { ...spec, available: false, helpHash: '', reason: 'CLI_UNAVAILABLE' };
    const result = await this.cli(snapshot, [...spec.command, '--help'], os.tmpdir(), signal);
    const text = result.stdout, flags = [...text.matchAll(/--[\w-]+/g)].map(match => match[0]);
    const available = result.status === 'completed' && !result.truncated &&
      text.includes(`Usage: devecocli ${spec.command.join(' ')}`) && spec.flags.every(flag => flags.includes(flag));
    const value = { available, command: spec.command, flags, helpHash: stableHash(text),
      ...(!available ? { reason: 'CAPABILITY_UNVERIFIED' } : {}) };
    if (this.cache.size >= 64) this.cache.delete(this.cache.keys().next().value!);
    this.cache.set(key, value);
    return structuredClone(value);
  }
}
