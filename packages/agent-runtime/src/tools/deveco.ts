import fs from 'node:fs/promises';
import path from 'node:path';
import { CORE_VERSION, type ToolDescriptor } from '@quallens/contracts';
import { compareCompatSdkVersions, isTestPath, qualityExcludeMatch, qualityExcludeSummary, readQualityExclude,
  redactSecrets, type QualityExcludeMatch } from '@quallens/core';
import { COMPAT_RECORD_LIMIT, devecoArkts, devecoCompat, devecoCompatVersions, devecoLint, diagnosticsToFindings, toolchainCapabilities,
  type DevecoCheckResult, type ToolchainResolver, type ToolchainSnapshot } from '@quallens/toolchain';
import type { RegisteredTool } from './toolchain.js';

const string = (maxLength: number) => ({ type: 'string', minLength: 1, maxLength });
const statusOf = (result: DevecoCheckResult) => result.result.status === 'cancelled' ? 'cancelled' :
  result.result.status !== 'completed' ? 'failed' : result.result.truncated ? 'incomplete' : 'completed';

function targetPath(root: string, value: unknown): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || !value.trim() || value.includes('\0') || value.length > 1024) throw Error('DEVECO_PATH');
  const resolved = path.resolve(root, value);
  if (resolved !== root && !resolved.startsWith(root + path.sep)) throw Error('DEVECO_PATH');
  return resolved;
}

export async function prepareDevecoCheckTool(root: string, resolver: ToolchainResolver, snapshot: ToolchainSnapshot,
  revision: number, verify: () => Promise<void>, signal: AbortSignal): Promise<RegisteredTool> {
  const lint = await toolchainCapabilities.probe(resolver, snapshot, 'check.lint', signal);
  const arkts = await toolchainCapabilities.probe(resolver, snapshot, 'check.arkts', signal);
  if (!lint.available && !arkts.available) throw Error('DEVECO_CHECK_UNAVAILABLE');
  const descriptor: ToolDescriptor = {
    id: 'quality.devecoCheck', version: CORE_VERSION,
    description: '运行官方 DevEco CLI Code Linter / ArkTS 检查，返回文件、行、列、规则、消息和可定位的 Finding；不修改源码',
    inputSchema: { type: 'object', additionalProperties: false, properties: {
      path: string(1024), files: { type: 'array', maxItems: 200, items: string(1024) },
      mode: { enum: ['lint', 'arkts', 'both'] }
    } }, outputSchema: {}, effect: 'read', requiredCapabilities: ['check.lint', 'check.arkts'],
    timeoutMs: 180000, outputLimit: 1024 * 1024, resourceLocks: ['toolchain']
  };
  return { descriptor, binding: { projectRoot: await fs.realpath(root), targets: [await fs.realpath(root)],
    executableHash: snapshot.identity, configRevision: revision, verify },
  handler: async (args, runSignal) => {
    await verify();
    const mode = args.mode === 'lint' || args.mode === 'arkts' ? args.mode : 'both';
    if (mode !== 'arkts' && !lint.available) throw Error('DEVECO_LINT_UNAVAILABLE');
    if (mode !== 'lint' && !arkts.available) throw Error('DEVECO_ARKTS_UNAVAILABLE');
    const files = Array.isArray(args.files) ? args.files.map(value => String(value)) : [];
    if (files.some(file => !file || file.includes('\0') || path.isAbsolute(file) || file.split('/').includes('..')))
      throw Error('DEVECO_FILES');
    const target = targetPath(root, args.path);
    if (target && /\.(?:ets|ts)$/i.test(target) && !files.length)
      files.push(path.relative(root, target).replaceAll('\\', '/'));
    const lintResult = mode !== 'arkts' ? await devecoLint(resolver, snapshot, root, target, runSignal) : undefined;
    const arktsResult = mode !== 'lint' ? await devecoArkts(resolver, snapshot, root, files, runSignal) : undefined;
    const allDiagnostics = [...(lintResult?.diagnostics ?? []), ...(arktsResult?.diagnostics ?? [])];
    const exclusion = await readQualityExclude(root);
    // Product checks report what ships: test sources, mocks and generated
    // fixtures are left out, and the user's optional exclusion file is applied
    // as a separate filter. Both counts are reported so the exclusion is
    // visible instead of silent.
    const configuredMatches: QualityExcludeMatch[] = [];
    let testRemoved = 0;
    const diagnostics = allDiagnostics.filter(item => {
      if (isTestPath(item.file)) { testRemoved += 1; return false; }
      const match = qualityExcludeMatch(item.file, exclusion.config);
      if (match) { configuredMatches.push(match); return false; }
      return true;
    });
    const excluded = qualityExcludeSummary(configuredMatches, testRemoved);
    const findings = await diagnosticsToFindings(root, diagnostics, snapshot.tools.cli?.version ?? 'unknown');
    const results = [lintResult, arktsResult].filter((item): item is DevecoCheckResult => Boolean(item));
    const status = results.some(item => item.result.status === 'cancelled') ? 'cancelled' :
      results.some(item => item.result.status !== 'completed') ? 'failed' :
        results.some(item => item.result.truncated) || exclusion.gap ? 'incomplete' : 'completed';
    const failure = results.find(item => item.result.status !== 'completed');
    const failureDetail = failure ? (failure.result.stderr || failure.result.stdout || '').trim()
      .replace(/\s+/g, ' ').slice(0, 300) : '';
    return { data: { diagnostics, findings, excluded, excludedTestFindings: excluded.test,
      lint: lintResult ? { exitCode: lintResult.result.exitCode,
      status: statusOf(lintResult), truncated: lintResult.result.truncated } : null,
      arkts: arktsResult ? { exitCode: arktsResult.result.exitCode, status: statusOf(arktsResult),
        truncated: arktsResult.result.truncated } : null, toolchainIdentity: snapshot.identity },
      status, exitCode: results.at(-1)?.result.exitCode ?? null,
      truncated: results.some(item => item.result.truncated),
      missing: [
        ...(failure ? [failureDetail ? `官方静态检查未完整完成：${failureDetail}` :
          '官方静态检查未完整完成；保留已返回的诊断'] : []),
        ...(exclusion.gap ? [exclusion.gap] : []),
      ] };
  } };
}

export async function prepareDevecoCompatVersionsTool(root: string, resolver: ToolchainResolver, snapshot: ToolchainSnapshot,
  revision: number, verify: () => Promise<void>, signal: AbortSignal): Promise<RegisteredTool> {
  const capability = await toolchainCapabilities.probe(resolver, snapshot, 'check.compat.versions', signal);
  if (!capability.available) throw Error('DEVECO_COMPAT_VERSIONS_UNAVAILABLE');
  const descriptor: ToolDescriptor = {
    id: 'quality.devecoCompatVersions', version: CORE_VERSION,
    description: '列出官方 DevEco CLI 可用于 API 兼容性检查的源和目标 SDK 版本；传给 compat 时原样引用',
    inputSchema: { type: 'object', additionalProperties: false, properties: {} },
    outputSchema: {}, effect: 'read', requiredCapabilities: ['check.compat.versions'],
    timeoutMs: 60000, outputLimit: 128 * 1024, resourceLocks: ['toolchain']
  };
  return { descriptor, binding: { projectRoot: await fs.realpath(root), targets: [await fs.realpath(root)],
    executableHash: snapshot.identity, configRevision: revision, verify },
  handler: async (_args, runSignal) => {
    await verify();
    const result = await devecoCompatVersions(resolver, snapshot, root, runSignal);
    const status = statusOf({ result: result.result, diagnostics: [] });
    return { data: { versions: result.versions, count: result.versions.length, exitCode: result.result.exitCode,
      status, toolchainIdentity: snapshot.identity },
      status, exitCode: result.result.exitCode, truncated: result.result.truncated,
      missing: [
        ...(status !== 'completed' ? ['官方兼容版本列表未完整返回；不要据此判断可用版本'] : []),
        ...(status === 'completed' && !result.versions.length ? ['官方兼容版本列表为空；请升级 DevEco CLI 后重试'] : [])
      ] };
  } };
}

export async function prepareDevecoCompatTool(root: string, resolver: ToolchainResolver, snapshot: ToolchainSnapshot,
  revision: number, verify: () => Promise<void>, signal: AbortSignal): Promise<RegisteredTool> {
  const capability = await toolchainCapabilities.probe(resolver, snapshot, 'check.compat', signal);
  if (!capability.available) throw Error('DEVECO_COMPAT_UNAVAILABLE');
  const descriptor: ToolDescriptor = {
    id: 'quality.devecoCompat', version: CORE_VERSION,
    description: '用官方 DevEco CLI 对比较新 SDK 的 API 变更，提供代码位置及报告覆盖状态',
    inputSchema: { type: 'object', additionalProperties: false, required: ['sourceVersion', 'targetVersion'],
      properties: { sourceVersion: string(80), targetVersion: string(80) } },
    outputSchema: {}, effect: 'read', requiredCapabilities: ['check.compat'],
    timeoutMs: 180000, outputLimit: 1024 * 1024, resourceLocks: ['toolchain']
  };
  return { descriptor, binding: { projectRoot: await fs.realpath(root), targets: [await fs.realpath(root)],
    executableHash: snapshot.identity, configRevision: revision, verify },
  handler: async (args, runSignal) => {
    await verify();
    const sourceVersion = String(args.sourceVersion), targetVersion = String(args.targetVersion);
    const versionName = /^[A-Za-z0-9_][A-Za-z0-9_.()-]{0,79}$/;
    if (!versionName.test(sourceVersion) || !versionName.test(targetVersion)) throw Error('DEVECO_COMPAT_VERSION');
    const versions = { sourceVersion, targetVersion, toolchainIdentity: snapshot.identity };
    const order = compareCompatSdkVersions(targetVersion, sourceVersion);
    if (order !== undefined && order <= 0) {
      return { data: { ...versions, stage: 'version-order', processStatus: 'not-run', status: 'failed',
        diagnostics: [], findings: [], recordCount: null, exitCode: null, truncated: false, recordLimit: false },
      status: 'failed', exitCode: null, truncated: false,
      missing: [`目标版本必须晚于源版本（${sourceVersion} → ${targetVersion}）。官方命令只比较升级差异；` +
        '验证较早系统请核对目标 SDK 的 API、SysCap，并在对应系统上运行。'] };
    }
    const result = await devecoCompat(resolver, snapshot, root, sourceVersion, targetVersion, runSignal);
    const process = result.result;
    const findings = await diagnosticsToFindings(root, result.diagnostics, snapshot.tools.cli?.version ?? 'unknown');
    const recordLimit = result.recordCount !== null && result.recordCount > COMPAT_RECORD_LIMIT;
    const reportTruncated = result.recordCount !== null && result.recordCount > result.diagnostics.length;
    const truncated = process.truncated || reportTruncated;
    const stage = process.status !== 'completed' ? 'official-check' : 'report';
    const status = process.status === 'completed' && (result.report !== 'parsed' || truncated) ? 'incomplete' : statusOf(result);
    const missing: string[] = [];
    if (process.status === 'failed' || process.status === 'timedOut') {
      const lines = (process.stderr.trim() || process.stdout.trim()).split(/\r?\n/);
      const first = lines.find(line => /\berror\b|错误|失败/i.test(line)) ?? lines[0] ?? '';
      const reason = redactSecrets(first.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '')
        .replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').trim()).slice(0, 320);
      const cause = process.status === 'timedOut' ? '超时' : '失败';
      missing.push(`官方 API 兼容性检查${cause}${reason ? `：${reason}` : ''}`);
    } else if (process.status === 'completed' && result.report !== 'parsed') {
      missing.push(result.report === 'missing' ? '官方检查未生成可读取的兼容性报告' : '官方兼容性报告格式无效');
    }
    if (process.truncated) missing.push('官方命令输出已截断，不能视为完整检查');
    if (reportTruncated) missing.push(`兼容性报告仅返回 ${result.diagnostics.length}/${result.recordCount} 条记录；请用官方 check compat 导出完整报告`);
    return { data: { ...versions, diagnostics: result.diagnostics, findings, recordCount: result.recordCount,
      stage, processStatus: process.status, status, exitCode: process.exitCode, truncated, recordLimit },
    status, exitCode: process.exitCode, truncated, missing };
  } };
}
