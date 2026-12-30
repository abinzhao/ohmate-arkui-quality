import fs from 'node:fs/promises';
import path from 'node:path';
import { contentHash, stableHash, type Finding, type QualityRun, type ToolResult } from '@quallens/contracts';
import { applyBaseline, archiveScan, attachTaskReport, isTestPath, markdownReport, mergeOfficialFindings, readBaseline, readQualityExclude,
  qualityExcludeMatch, qualityGate, redactSecrets, type QualityGatePolicy } from '@quallens/core';
import { ConfigStore, redactSecretsValue, ResourceLocks, SourceReader } from '@quallens/agent-runtime';
import { devecoArkts, diagnosticsToFindings, ProcessRunner, ToolchainResolver } from '@quallens/toolchain';
import type { CliHost } from './host.js';
import type { Command } from './arguments.js';
import { outcome, type CliIO, type CliResult } from './io.js';
import { reportDocument, reportPath, writeReportFile } from './export-report.js';

const DEFAULT_OUTPUT = '.quallens/ci';
function qualityRun(result: ToolResult): QualityRun | undefined {
  const data = result.data as Partial<QualityRun> | undefined;
  return data && typeof data === 'object' && typeof data.runId === 'string' && typeof data.status === 'string' &&
    Array.isArray(data.findings) && Array.isArray(data.missing) && Array.isArray(data.errors)
    ? data as QualityRun : undefined;
}

/** 只接受官检自身的结束摘要。错误退出 1 与工具故障是两件事；空输出不证明零错误。 */
function completeArktsCheck(check: Awaited<ReturnType<typeof devecoArkts>>, fileCount: number): boolean {
  const { result, diagnostics } = check;
  if (result.truncated) return false;
  const output = (result.stdout + '\n' + result.stderr).replace(/\x1b\[[0-9;]*m/g, '');
  const counts = (re: RegExp) => [...output.matchAll(re)].map(match => Number(match[1]));
  const clean = counts(/^No errors found in (\d+) file\(s\)\.\s*$/gm);
  const errors = counts(/^ArkTS check found (\d+) error\(s\):\s*$/gm);
  const warnings = counts(/^Warnings \((\d+)\):\s*$/gm);
  const high = diagnostics.filter(item => item.severity === 'high').length;
  if (warnings.length > 1 || (warnings[0] ?? 0) !== diagnostics.length - high) return false;
  return high ? result.status === 'failed' && result.exitCode === 1 && !clean.length && errors.length === 1 && errors[0] === high :
    result.status === 'completed' && result.exitCode === 0 && !errors.length && clean.length === 1 && clean[0] === fileCount;
}

async function officialArktsGate(root: string, run: QualityRun, signal: AbortSignal): Promise<void> {
  const runner = new ProcessRunner(), disk = new SourceReader(root, []);
  const missing: string[] = [], findings = new Map<string, Finding>();
  const receipts: QualityRun['evidence'] = [];
  let files = 0, requested = 0, toolchain: string | undefined;
  let lease: Awaited<ReturnType<ResourceLocks['acquire']>> | undefined;
  try {
    const exclusion = await readQualityExclude(root);
    if (exclusion.gap) throw Error('排除清单无效');
    const sources = new Map(run.evidence.filter(e => (e.result === 'parsed' || e.result === 'incomplete') && /\.(?:ets|ts)$/.test(e.source) &&
      !/\.d\.(?:ets|ts)$/.test(e.source) && !isTestPath(e.source) && !qualityExcludeMatch(e.source, exclusion.config))
      .map(e => [e.source, e]));
    requested = sources.size;
    if (!requested) throw Error('没有可核对的产品源码或 SDK 解析结果');
    const inputs = [...sources.keys()].filter(file => file.endsWith('.ets'));
    if (inputs.length !== requested) missing.push(`官方 ArkTS 未验证 ${requested - inputs.length} 个 .ts 输入（工具仅支持 .ets）`);
    if (!inputs.length) throw Error('没有可提交的 .ets 文件');
    lease = await new ResourceLocks(root).acquire(['toolchain'], signal);
    const config = await new ConfigStore(root).readSnapshot();
    const resolver = new ToolchainResolver(runner, { node: config.tools.nodePath || undefined, cli: config.tools.cliPath || undefined });
    const snapshot = await resolver.discover(signal);
    if (!snapshot.sdk || !snapshot.tools.cli || !(await resolver.capability(snapshot, 'check.arkts', signal)).available)
      throw Error('DevEco SDK 或 check arkts 不可用');
    toolchain = snapshot.identity;
    // 被删除或失效的显式路径可能让官方工具回退到整个工程，须先核对非空输入。
    for (const file of sources.keys()) {
      signal.throwIfAborted();
      if ((await disk.read(file)).contentHash !== sources.get(file)!.contentHash) throw Error('扫描后源码已变化');
    }
    for (let start = 0; start < inputs.length;) {
      const batch: string[] = [];
      for (let size = 0; start < inputs.length && batch.length < 200 && size + inputs[start]!.length < 16000; start++) {
        size += inputs[start]!.length + 3;
        batch.push(inputs[start]!);
      }
      const check = await devecoArkts(resolver, snapshot, root, batch, signal);
      signal.throwIfAborted();
      if (!completeArktsCheck(check, batch.length) || check.diagnostics.some(d => !sources.has(d.file))) {
        missing.push(`官方 ArkTS 未验证从 ${batch[0]} 开始的 ${batch.length} 个输入：输出不完整或存在范围外诊断`);
        break;
      }
      const hash = stableHash({ inputs: batch.map(file => [file, sources.get(file)!.contentHash]), toolchain,
        exitCode: check.result.exitCode, stdout: contentHash(check.result.stdout), stderr: contentHash(check.result.stderr) });
      const id = 'official:arkts:' + hash;
      receipts.push({ id, source: 'devecocli check arkts', sourceVersion: snapshot.tools.cli.version, inputHash: run.inputHash,
        contentHash: hash, createdAt: new Date().toISOString(), environment: { toolchain, files: batch.length,
          exitCode: check.result.exitCode }, result: 'checked', missing: [] });
      const entries = await diagnosticsToFindings(root, check.diagnostics, snapshot.tools.cli.version);
      for (const [index, finding] of entries.entries()) {
        finding.line = check.diagnostics[index].line;
        finding.column = check.diagnostics[index].column;
        finding.evidence = [sources.get(finding.file)!.id, id];
        findings.set(finding.id, finding);
      }
      files += batch.length;
    }
    await resolver.verify(snapshot);
    if ((await disk.verify()).length || (await readQualityExclude(root)).hash !== exclusion.hash) throw Error('官检期间源码或排除范围已变化');
  } catch (error) {
    signal.throwIfAborted();
    missing.push('官方 ArkTS 签名未验证：' + redactSecrets(error instanceof Error ? error.message : String(error)).slice(0, 360));
    findings.clear(); receipts.length = 0; files = 0;
  } finally {
    try { await runner.close(); } finally { await lease?.release(); }
  }
  run.environment.officialArkts = { requested, files, status: missing.length ? 'unverified' : 'checked',
    ...(toolchain ? { toolchain } : {}) };
  run.finishedAt = new Date().toISOString();
  run.evidence.push(...receipts);
  const previousReport = run.report;
  mergeOfficialFindings(run, [...findings.values()], { sources: ['arkts'], status: missing.length ? 'incomplete' : 'completed', missing });
  // 零诊断合并不会刷新报告，但本次新增的官检回执仍须进入内层投影。
  if (run.report === previousReport) attachTaskReport(run);
}

/** 默认仅运行本地扫描；显式官检先合并证据，再统一应用基线与门禁。 */
export async function ciCommand(command: Command, host: CliHost, io: CliIO,
  capture?: (run: QualityRun, policy: QualityGatePolicy) => void): Promise<CliResult> {
  const output = command.options.output === '-' ? null : await reportPath(host.root, command.options.output === undefined
    ? DEFAULT_OUTPUT : String(command.options.output), true);
  const result = await host.projectScan({}, io.signal);
  let run = qualityRun(result);
  if (!run) return outcome({ output: null, written: [] }, 'incomplete', 'CI_PROJECT',
    [...result.missing, ...(result.error ? [result.error.code] : [])].length
      ? [...result.missing, ...(result.error ? [result.error.code] : [])]
      : ['quality.projectScan 未返回 QualityRun：工程缺少 build-profile.json5/oh-package.json5/hvigorfile.ts/AppScope/app.json5 或模块声明']);
  if (command.options.official === true && run.status !== 'cancelled') await officialArktsGate(host.root, run, io.signal);
  const raw = run;
  // 基线在门禁之前生效：被确认的存量问题不阻断，新增问题仍按原策略失败。
  const requested = typeof command.options['baseline-file'] === 'string' ? String(command.options['baseline-file']) : undefined;
  if (command.options.baseline === true || requested !== undefined) {
    const loaded = await readBaseline(host.root, requested, { required: true });
    run = applyBaseline(run, loaded.file, loaded.relative).run;
  }
  const baseline = (run.data as { baseline?: unknown } | undefined)?.baseline ?? null;
  const policy: QualityGatePolicy = command.options.gate === undefined ? 'high' : String(command.options.gate) as QualityGatePolicy;
  const decision = qualityGate(run, policy), gate = decision.status === 'passed';
  capture?.(run, policy);
  const files: string[] = [];
  if (output) {
    const candidates = ['scan.json', 'scan.md', 'scan.sarif', 'quallens.junit.xml'];
    const documents = [reportDocument(run), markdownReport(redactSecretsValue(run) as QualityRun),
      reportDocument(run, 'sarif'), reportDocument(run, 'junit', policy)];
    try {
      for (const name of candidates) {
        const info = await fs.lstat(path.join(output, name)).catch((error: NodeJS.ErrnoException) => {
          if (error.code !== 'ENOENT') throw error;
        });
        if (info && !info.isFile()) throw Error('REPORT_OUTPUT');
      }
      for (const [index, name] of candidates.entries()) {
        io.signal.throwIfAborted();
        await writeReportFile(path.join(output, name), documents[index], true);
        files.push(name);
      }
    } catch (error) {
      if (io.signal.aborted) throw error;
      return outcome({ output, files, scanStatus: run.status, runId: run.runId }, 'failed', 'REPORT_OUTPUT',
        [...run.missing, '无法保存完整的 CI 报告；检查目标文件及目录权限']);
    }
  }
  if (command.options.archive === true) {
    try { await archiveScan(host.root, redactSecretsValue(raw) as QualityRun); }
    catch { return outcome({ output, files, scanStatus: run.status, gateStatus: decision.status, runId: run.runId },
      'failed', 'REPORT_ARCHIVE_WRITE', [...run.missing, '归档无法完成；请检查归档目录']); }
  }
  return outcome({ output, files, gate, gatePolicy: policy, baseline, scanStatus: run.status, runId: run.runId, inputHash: run.inputHash,
    ...(run.environment.officialArkts ? { officialArkts: run.environment.officialArkts } : {}),
    findings: run.findings.length, high: run.findings.filter(finding => finding.severity === 'high').length,
    failures: decision.failures.slice(0, 20) },
  decision.status === 'passed' ? 'completed' : decision.status,
  decision.status === 'passed' ? 'OK' : decision.status === 'incomplete' ? 'QUALITY_INCOMPLETE' : 'QUALITY_GATE', run.missing);
}
