import fs from 'node:fs/promises';
import path from 'node:path';
import { CORE_VERSION, type ToolDescriptor } from '@quallens/contracts';
import { captureCrash, devecoCrashLog, devecoStackLog, type CrashCaptureManifest, type CrashLogReport } from '@quallens/toolchain';
import type { ToolchainResolver, ToolchainSnapshot, ProcessRunner } from '@quallens/toolchain';
import type { AnalysisExecutor } from '../session/analysis.js';
import type { RegisteredTool } from './toolchain.js';

const string = (maxLength: number) => ({ type: 'string', minLength: 1, maxLength });
/** Host-owned crash capture: fixed hdc commands only, project-local output, no caller-supplied shell. */
export async function prepareCrashTool(root: string, runner: ProcessRunner, resolver: ToolchainResolver,
  snapshot: ToolchainSnapshot, revision: number, verify: () => Promise<void>, analyze: AnalysisExecutor,
  signal: AbortSignal): Promise<RegisteredTool> {
  signal.throwIfAborted();
  const hdc = snapshot.tools.hdc?.realPath;
  const crashCapability = await resolver.capability(snapshot, 'log.crash', signal);
  const stackCapability = await resolver.capability(snapshot, 'log.stack', signal);
  if (!hdc && !crashCapability.available) throw Error('DEVICE_CAPABILITY_UNAVAILABLE: hdc unavailable');
  const projectRoot = await fs.realpath(root);
  const descriptor: ToolDescriptor = {
    id: 'crash.collect', version: CORE_VERSION,
    description: '采集设备 faultlog/hilog，并用官方 devecocli log --crash 定位崩溃线程与工程内代码位置',
    inputSchema: { type: 'object', additionalProperties: false, required: ['device', 'bundleName'], properties: {
      device: string(128), bundleName: string(200),
      maxFaultLogs: { type: 'integer', minimum: 1, maximum: 8 },
      fromSeconds: { type: 'integer', minimum: 1, maximum: 86400 },
      toSeconds: { type: 'integer', minimum: 0, maximum: 86399 },
      includeHilog: { type: 'boolean' }
    } }, outputSchema: {}, effect: 'capture', requiredCapabilities: hdc ? ['crash.collect'] : ['log.crash'],
    timeoutMs: 300000, outputLimit: 2 * 1024 * 1024, resourceLocks: ['devices']
  };
  return { descriptor, binding: { projectRoot, targets: [projectRoot], executableHash: snapshot.identity,
    configRevision: revision, verify }, handler: async (args, callSignal) => {
    await verify();
    if (!hdc) throw Error('DEVICE_CAPABILITY_UNAVAILABLE: hdc unavailable');
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const captureRoot = path.join(projectRoot, '.quallens', 'crash');
    await fs.mkdir(captureRoot, { recursive: true });
    const outputDir = await fs.mkdtemp(path.join(captureRoot, stamp + '-'));
    const capture: CrashCaptureManifest = await captureCrash(runner, hdc, {
      device: args.device as string, bundleName: args.bundleName as string, outputDir,
      maxFaultLogs: args.maxFaultLogs as number | undefined, includeHilog: args.includeHilog as boolean | undefined,
      fromSeconds: args.fromSeconds as number | undefined, toSeconds: args.toSeconds as number | undefined,
      signal: callSignal
    });
    const observed = capture.receipt.records.find(item => item.timing === 'in-window') ?? capture.receipt.records[0];
    const latest = capture.faultlogs.find(item => item.name === observed?.name && item.sha256 === observed.sha256);
    const missing = [...capture.missing];
    let report: CrashLogReport | undefined;
    if (!latest) return { data: { capture, report: null }, status: 'incomplete' as const,
      missing: [...missing, '没有可分析的 faultlog'] };
    if (crashCapability.available) {
      const analyzed = await devecoCrashLog(resolver, snapshot, projectRoot, latest.path, callSignal);
      report = analyzed.report;
      if (report) await fs.writeFile(path.join(outputDir, 'crash-report.json'), JSON.stringify(report, null, 2));
      else missing.push(`官方 log --crash 分析未完成：${analyzed.error ?? 'unknown'}`);
    } else missing.push('当前 DevEco CLI 不支持 log --crash，仅保留原始 faultlog');
    const environment = {
      device: capture.deviceFields['const.product.model'],
      os: capture.deviceFields['const.ohos.apiversion'],
      build: observed?.buildId ?? undefined
    };
    const diagnosis = await analyze('crash', { projectRoot, importPath: latest.path, environment }, callSignal);
    return { data: { capture, report: report ?? null, analysis: diagnosis,
      analysisScope: { sha256: latest.sha256, timing: observed?.timing ?? 'unverified' } },
      status: missing.length ? 'incomplete' : diagnosis.status === 'completed' ? 'completed' : 'incomplete',
      missing: [...missing, ...diagnosis.missing], evidence: diagnosis.evidence };
  } };
}


/**
 * Read-only faultlog inspection: official `devecocli log --crash/--stack` over a
 * project-relative file. No device access, so it is a `read` tool without an
 * approval gate.
 */
export async function prepareCrashInspectTool(root: string, resolver: ToolchainResolver, snapshot: ToolchainSnapshot,
  revision: number, verify: () => Promise<void>, signal: AbortSignal): Promise<RegisteredTool> {
  signal.throwIfAborted();
  const crashCapability = await resolver.capability(snapshot, 'log.crash', signal);
  const stackCapability = await resolver.capability(snapshot, 'log.stack', signal);
  if (!crashCapability.available && !stackCapability.available) throw Error('DEVECO_CRASH_UNAVAILABLE');
  const projectRoot = await fs.realpath(root);
  const descriptor: ToolDescriptor = {
    id: 'crash.inspect', version: CORE_VERSION,
    description: '用官方 devecocli log 分析工程内 faultlog 或采样栈文件，定位崩溃线程与工程内代码位置；只读，不采集设备',
    inputSchema: { type: 'object', additionalProperties: false, required: ['path'], properties: {
      path: string(1024), mode: { enum: ['crash', 'stack'] },
      limit: { type: 'integer', minimum: 1, maximum: 100 }
    } }, outputSchema: {}, effect: 'read',
    requiredCapabilities: [crashCapability.available ? 'log.crash' : 'log.stack'],
    timeoutMs: 180000, outputLimit: 2 * 1024 * 1024, resourceLocks: ['toolchain']
  };
  return { descriptor, binding: { projectRoot, targets: [projectRoot], executableHash: snapshot.identity,
    configRevision: revision, verify }, handler: async (args, callSignal) => {
    await verify();
    const target = path.resolve(projectRoot, String(args.path));
    if (target !== projectRoot && !target.startsWith(projectRoot + path.sep)) throw Error('CRASH_PATH');
    if (!await fs.stat(target).then(stat => stat.isFile() || stat.isDirectory(), () => false)) throw Error('CRASH_PATH');
    const mode = args.mode === 'stack' ? 'stack' : 'crash';
    if (mode === 'stack' ? !stackCapability.available : !crashCapability.available)
      throw Error(mode === 'stack' ? 'DEVECO_STACK_UNAVAILABLE' : 'DEVECO_CRASH_UNAVAILABLE');
    const analyzed = mode === 'stack'
      ? await devecoStackLog(resolver, snapshot, projectRoot, target, Number(args.limit ?? 20), callSignal)
      : await devecoCrashLog(resolver, snapshot, projectRoot, target, callSignal);
    const relative = path.relative(projectRoot, target).replaceAll('\\', '/') || '.';
    if (!analyzed.report) return { data: { source: 'file', path: relative, mode, error: analyzed.error ?? null },
      status: 'incomplete' as const, missing: [analyzed.error ?? '官方分析未返回结构化结果'] };
    return { data: { source: 'file', path: relative, mode, report: analyzed.report,
      exitCode: analyzed.result.exitCode, toolchainIdentity: snapshot.identity },
      status: analyzed.result.status === 'completed' ? 'completed' as const : 'incomplete' as const,
      ...(analyzed.result.status === 'completed' ? {} : { missing: ['官方命令执行未完成'] }) };
  } };
}
