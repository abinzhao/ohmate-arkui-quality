import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stableHash } from '@quallens/contracts';
import { ProcessRunner, type ProcessResult } from '../process/runner.js';
import { executableNames, pathEntries } from '../platform.js';
import { fileIdentity, type ToolchainSnapshot } from '../discovery/resolver.js';
import type { DevecoDiagnostic } from './deveco.js';

export type CodeScannerSource = 'standalone' | 'deveco-plugin';
export interface CodeScannerDiscovery {
  available: boolean;
  source?: CodeScannerSource;
  executable?: string;
  script?: string;
  node?: string;
  version?: string;
  identity?: string;
  reason?: string;
}
export interface CodeScannerRun {
  discovery: CodeScannerDiscovery;
  result: ProcessResult;
  diagnostics: DevecoDiagnostic[];
  sarif: { file: string; bytes: number }[];
  missing: string[];
}

const MAX_SARIF_BYTES = 8 * 1024 * 1024;
const MAX_DIAGNOSTICS = 5000;

async function isFile(file: string): Promise<boolean> {
  return fs.stat(file).then(stat => stat.isFile(), () => false);
}

async function standaloneCandidates(): Promise<string[]> {
  const values: string[] = [];
  for (const directory of pathEntries(process.env, process.platform).slice(0, 48))
    for (const name of executableNames('codescanner', process.platform)) values.push(path.join(directory, name));
  return [...new Set(values)];
}

async function pluginVersion(home: string): Promise<string | undefined> {
  const lib = path.join(home, 'plugins', 'codescanner', 'lib');
  const files = await fs.readdir(lib).catch(() => []);
  return files.find(file => /^codescanner-[\d.]+\.jar$/.test(file))?.replace(/^codescanner-|\.jar$/g, '');
}

/**
 * DevEco 26.0.0 ships the same CodeScanner engines inside the IDE plugin as a
 * Node orchestrator. Prefer a standalone `codescanner` CLI when present; fall
 * back to the plugin agent so an IDE-only install is still usable. The result
 * records which path was actually used and never infers capability from a
 * version number.
 */
export async function discoverCodeScanner(snapshot: ToolchainSnapshot): Promise<CodeScannerDiscovery> {
  for (const candidate of await standaloneCandidates()) {
    if (!await isFile(candidate)) continue;
    try {
      const identity = await fileIdentity(candidate);
      return { available: true, source: 'standalone', executable: identity.realPath,
        version: 'standalone', identity: identity.hash };
    } catch { /* keep probing */ }
  }
  if (snapshot.home) {
    const script = path.join(snapshot.home, 'plugins', 'codescanner', 'code-scanner-agent', 'index.js');
    if (await isFile(script)) {
      try {
        const identity = await fileIdentity(script);
        const node = snapshot.tools.node?.realPath ?? process.execPath;
        return { available: true, source: 'deveco-plugin', script: identity.realPath, node,
          version: await pluginVersion(snapshot.home) ?? 'deveco-plugin', identity: identity.hash };
      } catch { /* keep probing */ }
    }
  }
  return { available: false, reason: 'CODESCANNER_UNAVAILABLE' };
}

function safeFile(root: string, uri: unknown): string | undefined {
  if (typeof uri !== 'string' || !uri || uri.length > 4096) return undefined;
  let value: string;
  const rest = uri.startsWith('file://') ? uri.slice('file://'.length) : undefined;
  try {
    // Cooddy uses file://src/main.cpp for a project-relative path.
    value = rest?.startsWith('/') ? fileURLToPath(uri) : decodeURIComponent(rest ?? uri);
  } catch { return undefined; }
  const relative = path.isAbsolute(value) ? path.relative(root, value) : value;
  const normalized = relative.replaceAll('\\', '/');
  if (!normalized || path.posix.isAbsolute(normalized) || path.win32.isAbsolute(normalized) ||
    normalized.includes('\0') || normalized.split('/').includes('..')) return undefined;
  return normalized;
}

const SEVERITY: Record<string, DevecoDiagnostic['severity']> = {
  error: 'high', warning: 'medium', note: 'low', none: 'low'
};

/** Parse the union of merged/homeflow/cpp SARIF files. Unlocatable results are dropped, not guessed. */
export function parseCodeScannerSarif(text: string, root: string): DevecoDiagnostic[] {
  let value: { runs?: unknown };
  try { value = JSON.parse(text.replace(/^\uFEFF/, '')) as typeof value; } catch { throw Error('CODESCANNER_SARIF_JSON'); }
  if (!Array.isArray(value.runs)) throw Error('CODESCANNER_SARIF_RUNS');
  const diagnostics: DevecoDiagnostic[] = [];
  const seen = new Set<string>();
  for (const run of value.runs) {
    if (!run || typeof run !== 'object') continue;
    const results = (run as { results?: unknown }).results;
    if (!Array.isArray(results)) continue;
    for (const result of results) {
      if (!result || typeof result !== 'object') continue;
      const item = result as Record<string, unknown>;
      const locations = Array.isArray(item.locations) ? item.locations : [];
      const physical = (locations[0] as Record<string, unknown> | undefined)?.physicalLocation as Record<string, unknown> | undefined;
      const artifact = physical?.artifactLocation as Record<string, unknown> | undefined;
      const region = physical?.region as Record<string, unknown> | undefined;
      const file = safeFile(root, artifact?.uri);
      if (!file) continue;
      const rule = String(item.ruleId ?? (item.rule as Record<string, unknown> | undefined)?.id ?? 'RESOURCE_LEAK').slice(0, 160);
      const message = String((item.message as Record<string, unknown> | undefined)?.text ?? rule).slice(0, 2000);
      const line = Number(region?.startLine), column = Number(region?.startColumn);
      if (!Number.isInteger(line) || line < 1) continue;
      const level = String(item.level ?? 'warning');
      const diagnostic: DevecoDiagnostic = {
        file, line, column: Number.isInteger(column) && column > 0 ? column : 1,
        severity: SEVERITY[level] ?? 'medium',
        rule: `DEVECO-CODESCANNER-${rule}`.slice(0, 200),
        message,
        suggestion: '按 CodeScanner 资源泄漏规则核对申请/释放配对、监听注销和句柄生命周期；静态候选不证明真实泄漏。',
        source: 'codescanner'
      };
      const key = `${diagnostic.file}:${diagnostic.line}:${diagnostic.column}:${diagnostic.rule}:${diagnostic.message}`;
      if (seen.has(key)) continue;
      seen.add(key);
      diagnostics.push(diagnostic);
      if (diagnostics.length >= MAX_DIAGNOSTICS) return diagnostics;
    }
  }
  return diagnostics;
}

async function readSarifFiles(directory: string, root: string): Promise<{ diagnostics: DevecoDiagnostic[];
  sarif: { file: string; bytes: number }[]; missing: string[] }> {
  const diagnostics: DevecoDiagnostic[] = [], sarif: { file: string; bytes: number }[] = [], missing: string[] = [];
  const files: string[] = await fs.readdir(directory).catch(() => []);
  // merged.sarif is the union of the engine outputs. Parsing both would duplicate
  // every result, so prefer it and only fall back to individual files.
  const selected: string[] = files.includes('merged.sarif') ? ['merged.sarif'] :
    files.filter(file => /\.sarif$/i.test(file)).sort();
  for (const name of selected) {
    const target = path.join(directory, name);
    const stat = await fs.stat(target).catch(() => undefined);
    if (!stat?.isFile() || stat.size > MAX_SARIF_BYTES) {
      missing.push(`${name}: SARIF 缺失或超过 8 MiB`);
      continue;
    }
    const text = await fs.readFile(target, 'utf8').catch(() => '');
    if (!text.trim()) { missing.push(`${name}: SARIF 为空`); continue; }
    sarif.push({ file: name, bytes: Buffer.byteLength(text) });
    try { diagnostics.push(...parseCodeScannerSarif(text, root)); }
    catch { missing.push(`${name}: SARIF 结构无法解析`); }
  }
  if (!sarif.length) missing.push('CodeScanner 未生成 SARIF；未声称扫描完成');
  return { diagnostics, sarif, missing };
}

async function cppAgentCompleted(logDir: string): Promise<boolean> {
  const log = path.join(logDir, 'code-scanner-agent.log');
  const stat = await fs.stat(log).catch(() => undefined);
  if (!stat?.isFile() || stat.size > 512 * 1024) return false;
  const text = await fs.readFile(log, 'utf8').catch(() => '');
  return /^\[[\dT:.-]+\] \[INFO\]\s+\[cpp-agent\] Succeeded in \d+(?:\.\d+)?ms\r?$/m.test(text);
}

/**
 * Runs a fixed CodeScanner command in a private temporary directory. The user
 * project is only read; logs and SARIF are removed after parsing.
 */
export async function runCodeScanner(runner: ProcessRunner, snapshot: ToolchainSnapshot, root: string,
  signal: AbortSignal, mode: 'arkts' | 'cpp' | 'both' = 'both'): Promise<CodeScannerRun> {
  const discovery = await discoverCodeScanner(snapshot);
  if (!discovery.available) {
    return { discovery, sarif: [], diagnostics: [],
      result: { status: 'failed', exitCode: null, stdout: '', stderr: discovery.reason ?? 'CODESCANNER_UNAVAILABLE',
        truncated: false, durationMs: 0 },
      missing: ['本机未找到 CodeScanner 可执行入口；未执行资源泄漏扫描'] };
  }
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'quallens-codescanner-'));
  const logDir = path.join(temporary, 'log'), outputDir = path.join(temporary, 'out');
  await fs.mkdir(logDir, { recursive: true });
  await fs.mkdir(outputDir, { recursive: true });
  try {
    const args = discovery.source === 'standalone' ?
      [root, '-s', snapshot.sdk ?? path.join(snapshot.home ?? '', 'sdk'), '-o', outputDir, '-f', 'sarif', '-l', logDir] :
      [discovery.script!, '--sdkPath', snapshot.sdk ?? path.join(snapshot.home ?? '', 'sdk'), '--projectPath', root,
        '--logDir', logDir, '--scope', root, '--outputDir', outputDir];
    if (discovery.source === 'standalone') {
      if (mode === 'arkts') args.push('--no-cpp');
      if (mode === 'cpp') args.push('--no-arkts');
    } else {
      if (mode === 'arkts') args.push('--no-cppRules');
      if (mode === 'cpp') args.push('--no-arktsRules');
    }
    const result = await runner.run({ executable: discovery.source === 'standalone' ? discovery.executable! : discovery.node!,
      args, cwd: temporary, timeoutMs: 180000, outputLimit: 512 * 1024 }, signal);
    // macOS /tmp and /var are symlinked; the engine reports canonical paths.
    // Parse against the canonical root so a valid project file is not rejected as outside.
    const parseRoot = await fs.realpath(root).catch(() => root);
    const parsed = await readSarifFiles(outputDir, parseRoot);
    const missing = [...parsed.missing];
    if (result.status !== 'completed')
      missing.push(`CodeScanner 未完整完成：${(result.stderr || result.stdout).trim().replace(/\s+/g, ' ').slice(0, 300) || result.status}`);
    else if (!parsed.sarif.length)
      missing.push('CodeScanner 退出码 0 但没有可核对的 SARIF；退出码不代表通过');
    if (discovery.source === 'deveco-plugin' && mode === 'both' && !await cppAgentCompleted(logDir))
      missing.push('CodeScanner 代理没有可核对的 C++ 引擎成功记录；不能按 ArkTS 结果宣称全部通过');
    return { discovery, result, diagnostics: parsed.diagnostics, sarif: parsed.sarif, missing };
  } finally {
    await fs.rm(temporary, { recursive: true, force: true }).catch(() => undefined);
  }
}

export function codeScannerIdentity(discovery: CodeScannerDiscovery): string {
  return stableHash({ source: discovery.source, executable: discovery.executable, script: discovery.script,
    node: discovery.node, version: discovery.version, identity: discovery.identity });
}
