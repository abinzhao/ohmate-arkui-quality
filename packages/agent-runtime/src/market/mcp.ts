import path from 'node:path';
import type { McpServerConfig } from '@ohmate/contracts';
import { fileIdentity, type FileIdentity } from '@ohmate/toolchain';
import type { MarketMcp } from './client.js';
import { marketSkillId } from './skill.js';
import type { ExtensionBundle } from '../extensions/bundle.js';

const managers = new Set(['npx', 'npm', 'pnpm', 'yarn', 'bunx']);
const python = new Set(['uvx', 'uv', 'python', 'python3', 'pipx']);
const placeholder = /\/path\/to\/|\$\{|\byour_path\b|<[^>]+>/i;
const namePattern = /^(?:@[a-z0-9._-]+\/)?[a-z0-9._-]+$/i;
const versionPattern = /^\d+\.\d+\.\d+$/;

export interface ParsedMcp { id: string; command: string; args: string[]; remote: boolean }
export interface McpAssessment {
  status: 'ready' | 'package' | 'remote' | 'placeholder' | 'reserved' | 'unsupported';
  reason: string; serverId?: string; command?: string; args?: string[];
  package?: { name: string; version: string }; script?: string;
}
export interface PackageQuery { name: string; version: string; bin: string; spec: string }

export function mcpServerId(enName: string): string {
  const value = marketSkillId(enName).slice(0, 48);
  if (!/^[a-z][a-z0-9_-]{1,47}$/.test(value)) throw Error('MARKET_MCP_ID');
  return value;
}
export function mcpExtensionId(enName: string): string {
  return `mcp-${marketSkillId(enName).slice(0, 59)}`;
}
function splitSpec(spec: string): { name: string; version: string } {
  const at = spec.lastIndexOf('@');
  return at <= 0 ? { name: spec, version: '' } : { name: spec.slice(0, at), version: spec.slice(at + 1) };
}
/** Read the single stdio server from a market configuration document; remote entries stay unsupported. */
export function parseMcpConfiguration(raw: string): ParsedMcp {
  let document: unknown;
  try { document = JSON.parse(raw); } catch { throw Error('MARKET_MCP_CONFIG'); }
  if (!document || typeof document !== 'object' || Array.isArray(document)) throw Error('MARKET_MCP_CONFIG');
  const record = document as Record<string, unknown>;
  if (record.mcp && typeof record.mcp === 'object') return { id: '', command: '', args: [], remote: true };
  const servers = record.mcpServers;
  if (!servers || typeof servers !== 'object' || Array.isArray(servers)) throw Error('MARKET_MCP_CONFIG');
  const entries = Object.entries(servers as Record<string, unknown>);
  if (entries.length !== 1) throw Error('MARKET_MCP_MULTIPLE');
  const [id, value] = entries[0];
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('MARKET_MCP_CONFIG');
  const server = value as Record<string, unknown>;
  if (typeof server.command !== 'string' || !server.command || server.command.length > 4096 || /[\0\r\n]/.test(server.command))
    throw Error('MARKET_MCP_CONFIG');
  const args = Array.isArray(server.args) ? server.args.filter((arg): arg is string => typeof arg === 'string').slice(0, 32) : [];
  if (args.length !== (Array.isArray(server.args) ? server.args.length : 0) || args.some(arg => arg.length > 4096 || /[\0\r\n]/.test(arg)))
    throw Error('MARKET_MCP_CONFIG');
  return { id, command: server.command, args, remote: server.type === 'remote' || typeof server.url === 'string' };
}
export function packageSpec(command: string, args: string[]): { name: string; version: string; index: number; separate: boolean } | null {
  const base = path.basename(command).toLowerCase().replace(/\.cmd$/, '');
  if (!managers.has(base)) return null;
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (arg === '-p' || arg === '--package') {
      const value = args[index + 1] ?? '', parsed = splitSpec(value);
      return namePattern.test(parsed.name) ? { ...parsed, index: index + 1, separate: true } : null;
    }
    if (arg.startsWith('--package=')) {
      const parsed = splitSpec(arg.slice(10));
      return namePattern.test(parsed.name) ? { ...parsed, index, separate: true } : null;
    }
    if (arg.startsWith('-')) continue;
    const parsed = splitSpec(arg);
    return namePattern.test(parsed.name) ? { ...parsed, index, separate: false } : null;
  }
  return null;
}
function expandable(command: string, args: string[]): boolean {
  return placeholder.test(command) || args.some(arg => placeholder.test(arg));
}
/** Classifies a market entry without writing files or starting a process. */
export function assessMcp(meta: MarketMcp): McpAssessment {
  let parsed: ParsedMcp;
  try { parsed = parseMcpConfiguration(meta.configuration); }
  catch (error) { return { status: 'unsupported', reason: String((error as Error).message).replace(/^Error:\s*/, '') }; }
  if (parsed.remote || /\bHosted\b/i.test(meta.deployType))
    return { status: 'remote', reason: '远程托管 MCP 暂不支持；当前仅安装本地 stdio 服务' };
  const serverId = mcpServerId(meta.enName);
  if (/ohmate|deveco/i.test(serverId)) return { status: 'reserved', reason: '服务标识与内置来源冲突' };
  if (expandable(parsed.command, parsed.args)) return { status: 'placeholder', reason: '市场配置仍是模板占位，需要填写真实路径' };
  const base = path.basename(parsed.command).toLowerCase().replace(/\.cmd$/, '');
  if (python.has(base)) return { status: 'unsupported', reason: '暂不支持 Python 启动器' };
  if (managers.has(base)) {
    const spec = packageSpec(parsed.command, parsed.args);
    if (!spec) return { status: 'unsupported', reason: '无法从启动参数解析 npm 包名' };
    return { status: 'package', reason: `安装期解析 npm 包 ${spec.name}`,
      serverId, command: parsed.command, args: parsed.args, package: { name: spec.name, version: spec.version } };
  }
  if (!path.isAbsolute(parsed.command)) return { status: 'unsupported', reason: '配置中的启动命令不是绝对路径' };
  if (/^(?:ba|z|da|c|tc|fi)?sh$|^(?:cmd|powershell|pwsh)$/i.test(base))
    return { status: 'unsupported', reason: '不接受 Shell 启动器' };
  return { status: 'ready', reason: '已可直接定位本地可执行文件', serverId, command: parsed.command, args: parsed.args };
}
/** npm metadata is read-only; the returned version pins the exact package later approved for install. */
export async function queryPackage(spec: { name: string; version: string }, run: (args: string[], signal: AbortSignal) =>
  Promise<{ status: string; stdout: string }>, signal: AbortSignal): Promise<PackageQuery> {
  const requested = spec.version && spec.version !== 'latest' ? `${spec.name}@${spec.version}` : `${spec.name}@latest`;
  const result = await run(['view', requested, 'version', 'bin', '--json'], signal);
  if (result.status !== 'completed') throw Error('MARKET_MCP_REGISTRY');
  let body: unknown;
  try { body = JSON.parse(result.stdout); } catch { throw Error('MARKET_MCP_REGISTRY'); }
  const record = body && typeof body === 'object' && !Array.isArray(body) ? body as Record<string, unknown> : null;
  if (!record) throw Error('MARKET_MCP_REGISTRY');
  const version = typeof record.version === 'string' ? record.version : '';
  const bin = record.bin;
  const relative = typeof bin === 'string' ? bin : bin && typeof bin === 'object' && !Array.isArray(bin) ?
    Object.values(bin as Record<string, unknown>).find((value): value is string => typeof value === 'string') : undefined;
  if (!versionPattern.test(version.split('-')[0]) || !relative || !/\.(?:mjs|cjs|js)$/.test(relative))
    throw Error('MARKET_MCP_REGISTRY');
  return { name: spec.name, version, bin: relative, spec: requested };
}
export function packageFolder(root: string, serverId: string): string {
  return path.join(root, '.ohmate', 'agent', 'market', 'mcp', serverId);
}
export function predictedScript(root: string, serverId: string, query: PackageQuery): string {
  const bin = query.bin.replace(/^\.\//, '');
  if (!bin || path.posix.isAbsolute(bin) || bin.split('/').some(part => !part || part === '.' || part === '..'))
    throw Error('MARKET_MCP_SCRIPT');
  return path.join(packageFolder(root, serverId), 'node_modules', query.name, bin);
}
export async function buildMcpBundle(meta: MarketMcp, assessment: McpAssessment, query: PackageQuery,
  script: string, node: FileIdentity): Promise<ExtensionBundle> {
  const serverId = assessment.serverId!, base = query.version.split('-')[0];
  const version = versionPattern.test(base) ? base : '1.0.0';
  const spec = packageSpec(assessment.command!, assessment.args ?? []);
  const extra = (assessment.args ?? []).slice(spec ? spec.index + (spec.separate ? 2 : 1) : 0)
    .filter(arg => !arg.startsWith('-'));
  const server: McpServerConfig = { id: serverId, command: node.realPath, args: [script, ...extra].slice(0, 32),
    enabled: false, executableHash: node.hash, toolPermissions: {} };
  const readme = [`# ${meta.name}`, '', meta.description || '市场安装的本地 MCP 服务。', '',
    `来源：${meta.repository || 'https://matrix.openharmony.cn/#/mcpSquare'}`, `启动：${query.spec}@${query.version}`, '',
    '安装后仍需在设置中显式启用扩展与服务；未登记的工具不会开放。'].join('\n');
  return {
    schemaVersion: 1,
    manifest: { schemaVersion: 1, id: mcpExtensionId(meta.enName), version, name: (meta.name || serverId).slice(0, 100),
      source: /^https?:\/\/\S{1,480}$/.test(meta.repository) ? meta.repository : 'https://matrix.openharmony.cn/#/mcpSquare',
      license: 'NOASSERTION', skills: [], mcpServers: [server], tools: [] },
    files: { 'README.md': readme.slice(0, 32768) }
  };
}

