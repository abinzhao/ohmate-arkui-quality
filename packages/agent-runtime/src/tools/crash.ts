import fs from 'node:fs/promises';
import path from 'node:path';
import { CORE_VERSION, type ToolDescriptor } from '@quallens/contracts';
import { captureCrash, type CrashCaptureManifest } from '@quallens/toolchain';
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
  if (!hdc) throw Error('DEVICE_CAPABILITY_UNAVAILABLE: hdc unavailable');
  const projectRoot = await fs.realpath(root);
  const descriptor: ToolDescriptor = {
    id: 'crash.collect', version: CORE_VERSION,
    description: '采集指定设备/应用的 faultlog、hilog、设备与构建信息，并生成复现报告；固定 hdc 命令，不执行任意 shell',
    inputSchema: { type: 'object', additionalProperties: false, required: ['device', 'bundleName'], properties: {
      device: string(128), bundleName: string(200),
      maxFaultLogs: { type: 'integer', minimum: 1, maximum: 8 },
      includeHilog: { type: 'boolean' }
    } }, outputSchema: {}, effect: 'capture', requiredCapabilities: ['crash.collect'],
    timeoutMs: 300000, outputLimit: 2 * 1024 * 1024, resourceLocks: ['devices']
  };
  return { descriptor, binding: { projectRoot, targets: [projectRoot], executableHash: snapshot.identity,
    configRevision: revision, verify }, handler: async (args, callSignal) => {
    await verify();
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const outputDir = path.join(projectRoot, '.quallens', 'crash', stamp);
    const capture: CrashCaptureManifest = await captureCrash(runner, hdc, {
      device: args.device as string, bundleName: args.bundleName as string, outputDir,
      maxFaultLogs: args.maxFaultLogs as number | undefined, includeHilog: args.includeHilog as boolean | undefined,
      signal: callSignal
    });
    const latest = capture.faultlogs[0];
    if (!latest) return { data: { capture }, status: 'incomplete', missing: [...capture.missing, '没有可分析的 faultlog'] };
    const environment = {
      device: capture.deviceFields['const.product.model'],
      os: capture.deviceFields['const.ohos.apiversion'],
      build: capture.deviceFields['const.product.software.version']
    };
    const analysis = await analyze('crash', { projectRoot, importPath: latest.path, environment }, callSignal);
    return { data: { capture, analysis }, status: capture.missing.length ? 'incomplete' : analysis.status === 'completed' ? 'completed' : 'incomplete',
      missing: [...capture.missing, ...analysis.missing], evidence: analysis.evidence };
  } };
}
