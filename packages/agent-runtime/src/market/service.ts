import fs from 'node:fs/promises';
import path from 'node:path';
import type { McpServerConfig } from '@ohmate/contracts';
import { ProcessRunner, fileIdentity } from '@ohmate/toolchain';
import type { ToolRegistry } from '../tools/registry.js';
import { managedDirectory, readBounded } from '../storage/files.js';
import { ExtensionControl, type ExtensionControlPlan } from '../extensions/control.js';
import { registerExtensionOperation } from '../extensions/service.js';
import type { ExtensionBundle } from '../extensions/bundle.js';
import { MarketClient, type MarketMcp, type MarketPage, type MarketQuery, type MarketSkill } from './client.js';
import { buildSkillBundle } from './skill.js';
import { assessMcp, buildMcpBundle, mcpExtensionId, packageFolder, predictedScript, queryPackage, type McpAssessment } from './mcp.js';

export interface MarketSkillPreview {
  market: MarketSkill; files: number; plan: ExtensionControlPlan;
  enable: { extension: string };
}
export interface MarketMcpPreview {
  market: MarketMcp; assessment: McpAssessment; plan?: ExtensionControlPlan;
  install?: { name: string; version: string }; enable?: { extension: string; server: string; authorizedTools: 0 };
}
export interface McpPackage { name: string; version: string }

/** Market operations reuse the extension store, host approval and config revision boundaries. */
export class MarketService {
  readonly control: ExtensionControl;
  private readonly runner = new ProcessRunner();
  constructor(readonly root: string, private readonly client = new MarketClient()) { this.control = new ExtensionControl(root); }
  skills(query: MarketQuery = {}): Promise<MarketPage<MarketSkill>> { return this.client.skills(query); }
  mcps(query: MarketQuery = {}): Promise<MarketPage<MarketMcp>> { return this.client.mcps(query); }
  async skillDetail(enName: string): Promise<MarketSkill> { return this.client.skillDetail(enName); }
  async mcpDetail(id: string): Promise<MarketMcp> { return this.client.mcpDetail(id); }
  async previewSkill(enName: string): Promise<MarketSkillPreview> {
    const market = await this.client.skillDetail(enName);
    if (!market.digest) throw Error('MARKET_HASH');
    const bundle = buildSkillBundle(market, await this.client.skillArchive(enName, market.digest));
    return { market, files: Object.keys(bundle.files).length, enable: { extension: bundle.manifest.id },
      plan: await this.control.preview({ action: 'install', bundle }) };
  }
  async previewMcp(id: string): Promise<MarketMcpPreview> {
    const market = await this.client.mcpDetail(id), assessment = assessMcp(market);
    if (assessment.status !== 'ready' && assessment.status !== 'package') return { market, assessment };
    const extension = mcpExtensionId(market.enName);
    if (assessment.status === 'ready') {
      const bundle = await this.localBundle(market, assessment);
      return { market, assessment, plan: await this.control.preview({ action: 'install', bundle }),
        enable: { extension: bundle.manifest.id, server: assessment.serverId!, authorizedTools: 0 } };
    }
    const query = await this.packageInfo(assessment, AbortSignal.timeout(60000));
    const node = await fileIdentity(process.execPath);
    const bundle = await buildMcpBundle(market, assessment, query, predictedScript(this.root, assessment.serverId!, query), node);
    return { market, assessment, install: { name: query.name, version: query.version },
      plan: await this.control.preview({ action: 'install', bundle }),
      enable: { extension, server: assessment.serverId!, authorizedTools: 0 } };
  }
  /** A resolved absolute command needs no download; node launchers must point at a real script. */
  private async localBundle(market: MarketMcp, assessment: McpAssessment): Promise<ExtensionBundle> {
    const executable = await fileIdentity(assessment.command!);
    const args = [...(assessment.args ?? [])];
    if (/^node(?:js)?$/i.test(path.basename(executable.realPath).replace(/\.exe$/i, ''))) {
      const script = args[0];
      if (!script || !path.isAbsolute(script) || !/\.(?:mjs|cjs|js)$/.test(script)) throw Error('MARKET_MCP_SCRIPT');
      args[0] = (await fileIdentity(script)).realPath;
    }
    const server: McpServerConfig = { id: assessment.serverId!, command: executable.realPath, args: args.slice(0, 32),
      enabled: false, executableHash: executable.hash, toolPermissions: {} };
    return { schemaVersion: 1, manifest: { schemaVersion: 1, id: mcpExtensionId(market.enName),
      version: '1.0.0', name: (market.name || assessment.serverId!).slice(0, 100),
      source: /^https?:\/\/\S{1,480}$/.test(market.repository) ? market.repository : 'https://matrix.openharmony.cn/#/mcpSquare',
      license: 'NOASSERTION', skills: [], mcpServers: [server], tools: [] },
    files: { 'README.md': `# ${market.name}\n\n${market.description || '市场安装的本地 MCP 服务。'}\n\n来源：${market.repository || 'https://matrix.openharmony.cn/#/mcpSquare'}\n` } };
  }
  private async packageInfo(assessment: McpAssessment, signal: AbortSignal) {
    return queryPackage(assessment.package!, async (args, callSignal) => {
      const result = await this.runner.run({ executable: 'npm', args, cwd: this.root,
        timeoutMs: 60000, outputLimit: 256 * 1024 }, AbortSignal.any([signal, callSignal]));
      return { status: result.status, stdout: result.stdout };
    }, signal);
  }
  /** Rebuilds the pinned install command from the approved plan; the script path must match the plan. */
  private async preparePackage(plan: ExtensionControlPlan, pkg: McpPackage): Promise<(signal: AbortSignal) => Promise<void>> {
    const server = plan.change?.bundle?.manifest.mcpServers[0];
    if (!server || plan.change?.operation !== 'install') throw Error('MARKET_MCP_PLAN');
    if (!/^(?:@[a-z0-9._-]+\/)?[a-z0-9._-]+$/i.test(pkg.name) || !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(pkg.version))
      throw Error('MARKET_MCP_PACKAGE');
    const folder = packageFolder(this.root, server.id), script = server.args[0] ?? '';
    const container = path.join(folder, 'node_modules', pkg.name);
    if (!script.startsWith(container + path.sep) || path.relative(container, script).startsWith('..')) throw Error('MARKET_MCP_PLAN');
    return async signal => {
      const base = await managedDirectory(this.root, ['.ohmate', 'agent', 'market', 'mcp'], true);
      await fs.mkdir(path.join(base, server.id), { recursive: true, mode: 0o700 });
      const result = await this.runner.run({ executable: 'npm',
        args: ['install', '--prefix', folder, '--no-save', '--ignore-scripts', '--no-audit', '--no-fund', '--loglevel=error',
          `${pkg.name}@${pkg.version}`], cwd: folder, timeoutMs: 300000, outputLimit: 256 * 1024 }, signal);
      if (result.status !== 'completed') throw Error(`MARKET_MCP_INSTALL: ${result.status}`);
      const manifest = JSON.parse(new TextDecoder('utf-8', { fatal: true })
        .decode(await readBounded(path.join(folder, 'node_modules', pkg.name, 'package.json'), 256 * 1024))) as { version?: unknown };
      if (manifest.version !== pkg.version) throw Error('MARKET_MCP_VERSION');
      await fileIdentity(script);
    };
  }
  async register(registry: ToolRegistry, raw: ExtensionControlPlan, pkg?: McpPackage): Promise<string> {
    const plan = raw.change;
    if (!plan) throw Error('MARKET_PLAN');
    const prepare = pkg ? await this.preparePackage(raw, pkg) : undefined;
    return registerExtensionOperation(registry, this.root, this.control.store, plan, raw.revision,
      { prepare, timeoutMs: prepare ? 360000 : 30000 });
  }
  async close(): Promise<void> { await this.runner.close(); }
}
