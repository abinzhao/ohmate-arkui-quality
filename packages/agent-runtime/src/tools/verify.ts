import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { CORE_VERSION, type ToolDescriptor } from '@quallens/contracts';
import { redactSecrets, verifyData, verifyMarkdown } from '@quallens/core';
import { parseDeviceList, selectDevice, deviceListArguments, DEVICE_LIST_TIMEOUT_MS, parseVerifyResult,
  verifyArguments, verifyConclusion, verifyGaps, verifyLogArguments, verifyScreenshotArguments,
  type ProcessRunner, type ToolchainResolver, type ToolchainSnapshot } from '@quallens/toolchain';
import type { RegisteredTool } from './toolchain.js';

export interface VerifyRunOptions {
  testPlan: string;
  bundleName?: string;
  device?: string;
  freshStart?: boolean;
  logKeywords?: string;
}

const MAX_SCREENSHOTS = 16;
const MAX_LOG_CHARS = 200_000;

/** Bundle name comes from the project, never from a device query that could pick another app. */
async function projectBundleName(root: string): Promise<string | undefined> {
  const file = path.join(root, 'AppScope', 'app.json5');
  try {
    const stat = await fs.lstat(file);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 1024 * 1024) return undefined;
    const text = await fs.readFile(file, 'utf8');
    // app.json5 may quote the key (`"bundleName":`) or leave it bare.
    return /["']?bundleName["']?\s*:\s*['"]([A-Za-z][\w.]*)['"]/.exec(text)?.[1];
  } catch { return undefined; }
}

async function filesIn(directory: string): Promise<{ file: string; bytes: number }[]> {
  const entries = await fs.readdir(directory, { withFileTypes: true }).catch(() => []);
  const result: { file: string; bytes: number }[] = [];
  for (const entry of entries) {
    if (result.length >= MAX_SCREENSHOTS) break;
    if (!entry.isFile() || !/\.(png|jpe?g)$/i.test(entry.name)) continue;
    const target = path.join(directory, entry.name);
    const stat = await fs.stat(target).catch(() => undefined);
    if (stat?.isFile() && stat.size > 0) result.push({ file: target, bytes: stat.size });
  }
  return result;
}

/**
 * Device functional verification: a natural-language plan runs on the device and
 * the conclusion stays one of passed/failed/unsupported/invalid-plan/incomplete.
 * Only a completed run with a negative verdict is reported as a failure.
 */
export async function prepareVerifyTool(root: string, resolver: ToolchainResolver, snapshot: ToolchainSnapshot,
  revision: number, verify: () => Promise<void>, signal: AbortSignal,
  _runner?: ProcessRunner): Promise<RegisteredTool> {
  const descriptor: ToolDescriptor = {
    id: 'verify.run', version: CORE_VERSION,
    description: '在已连接设备上按自然语言测试计划执行功能验证，返回步骤结果、设备日志与截图；证据不足时不判定为失败',
    inputSchema: { type: 'object', additionalProperties: false, required: ['testPlan'], properties: {
      testPlan: { type: 'string', minLength: 1, maxLength: 8000 },
      bundleName: { type: 'string', minLength: 3, maxLength: 200 },
      device: { type: 'string', minLength: 1, maxLength: 128 },
      freshStart: { type: 'boolean' },
      logKeywords: { type: 'string', maxLength: 200 }
    } },
    outputSchema: {}, effect: 'capture', requiredCapabilities: ['device.list', 'verify.run'], timeoutMs: 600000,
    outputLimit: 512 * 1024, resourceLocks: ['devices']
  };
  const projectRoot = await fs.realpath(root);
  return { descriptor, binding: { projectRoot, targets: [projectRoot],
    executableHash: snapshot.identity, configRevision: revision, verify },
  handler: async (args, runSignal) => {
    await verify();
    const options = args as unknown as VerifyRunOptions;
    const capability = await resolver.capability(snapshot, 'verify.run', runSignal);
    if (!capability.available) throw Error('VERIFY_UNAVAILABLE: 当前 DevEco CLI 不支持 verify；请升级后重试');
    const bundleName = options.bundleName?.trim() || await projectBundleName(root);
    if (!bundleName) throw Error('VERIFY_BUNDLE: 未指定 --bundle，且工程 AppScope/app.json5 没有 bundleName');
    const listed = await resolver.cli(snapshot, deviceListArguments(), root, runSignal, { timeoutMs: DEVICE_LIST_TIMEOUT_MS });
    if (listed.status !== 'completed' || listed.truncated)
      throw Error(`DEVICE_LIST_FAILED: ${listed.status}${listed.exitCode === null ? '' : ` / ${listed.exitCode}`}`);
    const devices = parseDeviceList(listed.stdout);
    if (!devices.length) return { data: { device: null, conclusion: 'incomplete' }, status: 'incomplete' as const,
      missing: ['没有已连接设备或运行中的模拟器；先启动模拟器或连接真机后重试'] };
    const device = selectDevice(devices, options.device, true);
    const serial = device.serial ?? device.name;
    const plan = options.testPlan;
    const argsList = verifyArguments({ testPlan: plan, bundleName, device: serial,
      freshStart: options.freshStart === true });
    const run = await resolver.cli(snapshot, argsList, root, runSignal, { timeoutMs: 540000, outputLimit: 512 * 1024 });
    const parsed = parseVerifyResult(`${run.stdout}\n${run.stderr}`);
    const conclusion = verifyConclusion(parsed);
    const missing = verifyGaps(parsed);
    if (run.status !== 'completed' && !parsed.reason && !parsed.failType)
      missing.push(`verify 命令未正常结束（${run.status}）`);
    const runId = randomUUID();
    const directory = path.join(root, '.quallens', 'verify', runId);
    // Only a run that produced an id has logs or screenshots to keep; a missing
    // model must not leave an empty directory behind.
    if (parsed.id) await fs.mkdir(directory, { recursive: true, mode: 0o700 });
    let log: { file: string; bytes: number } | undefined;
    if (parsed.id) {
      const logCapability = await resolver.capability(snapshot, 'verify.log', runSignal).catch(() => undefined);
      if (logCapability?.available) {
        const text = await resolver.cli(snapshot, verifyLogArguments(parsed.id, options.logKeywords, MAX_LOG_CHARS),
          root, runSignal, { timeoutMs: 60000, outputLimit: 512 * 1024 }).catch(() => undefined);
        if (text?.status === 'completed' && text.stdout.trim()) {
          const file = path.join(directory, 'device.log');
          const redacted = redactSecrets(text.stdout).slice(0, MAX_LOG_CHARS);
          await fs.writeFile(file, redacted, { mode: 0o600 });
          log = { file, bytes: Buffer.byteLength(redacted) };
        } else missing.push('未取得设备日志');
      } else missing.push('当前 DevEco CLI 不支持 verify log；未取得设备日志');
      const shotCapability = await resolver.capability(snapshot, 'verify.screenshot', runSignal).catch(() => undefined);
      if (shotCapability?.available)
        await resolver.cli(snapshot, verifyScreenshotArguments(parsed.id, directory), root, runSignal,
          { timeoutMs: 120000 }).catch(() => undefined);
    }
    const relative = (value: string) => path.relative(root, value).replaceAll('\\', '/');
    const screenshots = (await filesIn(directory)).map(item => ({ ...item, file: relative(item.file) }));
    const data = verifyData({ conclusion, ...(parsed.id ? { taskId: parsed.id } : {}),
      ...(parsed.failType ? { failType: parsed.failType } : {}), ...(parsed.reason ? { reason: parsed.reason } : {}),
      device: { name: device.name, serial: device.serial, kind: device.kind }, bundleName, testPlan: plan,
      successPart: parsed.successPart, failPart: parsed.failPart,
      ...(log ? { log: { file: relative(log.file), bytes: log.bytes } } : {}), screenshots, missing,
      ...(parsed.id ? { artifactsRoot: path.relative(root, directory).replaceAll('\\', '/') } : {}) });
    return { data: { ...data, markdown: verifyMarkdown(data) },
      status: conclusion === 'passed' ? 'completed' as const : conclusion === 'failed' ? 'failed' as const : 'incomplete' as const,
      missing };
  } };
}
