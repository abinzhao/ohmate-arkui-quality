import fs from 'node:fs/promises';
import path from 'node:path';
import { CORE_VERSION, type ToolDescriptor } from '@quallens/contracts';
import { isTestPath, qualityExcludeMatch, qualityExcludeSummary, readQualityExclude, type QualityExcludeMatch } from '@quallens/core';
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
    description: '列出官方 DevEco CLI 可用于 API 兼容性检查的 source/target SDK 版本；版本字符串含括号，传给 compat 时需原样引用',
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
    description: '运行官方 DevEco CLI API 兼容性检查，返回 API 变更、受影响版本和代码位置',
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
    if (!sourceVersion || !targetVersion || sourceVersion.length > 80 || targetVersion.length > 80 ||
      /[\u0000-\u001f]/.test(sourceVersion + targetVersion)) throw Error('DEVECO_COMPAT_VERSION');
    const result = await devecoCompat(resolver, snapshot, root, sourceVersion, targetVersion, runSignal);
    const findings = await diagnosticsToFindings(root, result.diagnostics, snapshot.tools.cli?.version ?? 'unknown');
    const recordLimit = result.diagnostics.length >= COMPAT_RECORD_LIMIT;
    return { data: { diagnostics: result.diagnostics, findings, exitCode: result.result.exitCode,
      status: statusOf(result), truncated: result.result.truncated || recordLimit, recordLimit,
      toolchainIdentity: snapshot.identity },
      status: statusOf(result), exitCode: result.result.exitCode, truncated: result.result.truncated || recordLimit,
      missing: [
        ...(result.result.status !== 'completed' ? ['API 兼容性检查未完整完成；保留已返回的记录'] : []),
        ...(recordLimit ? [`兼容性记录超过 ${COMPAT_RECORD_LIMIT} 条，工具结果只保留前 ${COMPAT_RECORD_LIMIT} 条；请用官方 check compat 查看完整报告`] : [])
      ] };
  } };
}
