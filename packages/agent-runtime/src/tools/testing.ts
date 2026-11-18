import fs from 'node:fs/promises';
import path from 'node:path';
import { CORE_VERSION, type ToolDescriptor } from '@quallens/contracts';
import { redact } from '@quallens/core';
import { parseDeviceList, selectDevice, deviceListArguments, DEVICE_LIST_TIMEOUT_MS,
  testingListArguments, testingRunArguments, parseTestingList, parseTestingRun,
  type ToolchainResolver, type ToolchainSnapshot } from '@quallens/toolchain';
import type { RegisteredTool } from './toolchain.js';

export interface TestingRunToolOptions {
  service: string;
  bundleName: string;
  device?: string;
  duration?: number;
  type?: string;
}

const MAX_REPORT_FILES = 40;
const MAX_STDOUT = 4000;

/** The client's own reason line (missing install, missing login, region block). */
function clientReason(text: string): string | undefined {
  return text.split('\n').map(line => line.trim())
    .find(line => /错误|error|未找到|not found|未安装|未登录|login/i.test(line))?.slice(0, 300);
}

/** Bounded directory listing: names and sizes only, never file contents or links. */
async function reportFiles(directory: string): Promise<{ name: string; bytes: number }[]> {
  const entries = await fs.readdir(directory, { withFileTypes: true }).catch(() => []);
  const files: { name: string; bytes: number }[] = [];
  for (const entry of entries.slice(0, MAX_REPORT_FILES)) {
    if (!entry.isFile()) continue;
    const stat = await fs.stat(path.join(directory, entry.name)).catch(() => undefined);
    if (stat?.isFile()) files.push({ name: entry.name.slice(0, 200), bytes: stat.size });
  }
  return files;
}

/**
 * DevEco Testing services run on a real device and produce a report directory.
 *
 * The client exits 0 even for a failing service, so this tool never reports
 * `passed`: it either surfaces an explicit error, or returns the report as
 * evidence with the verdict still unread.
 */
export async function prepareTestingTool(id: 'test.serviceList' | 'test.serviceRun', root: string,
  resolver: ToolchainResolver, snapshot: ToolchainSnapshot, revision: number,
  verify: () => Promise<void>, signal: AbortSignal): Promise<RegisteredTool> {
  const listing = id === 'test.serviceList';
  const descriptor: ToolDescriptor = {
    id, version: CORE_VERSION,
    description: listing
      ? '列出 DevEco Testing 检测服务与安装状态；不执行检测'
      : '在已连接设备上执行 DevEco Testing 检测服务（内存泄漏/稳定性/性能等），返回任务号与报告目录；服务退出码为 0 不代表通过',
    inputSchema: { type: 'object', additionalProperties: false, properties: listing ? {} : {
      service: { type: 'string', minLength: 1, maxLength: 64 },
      bundleName: { type: 'string', minLength: 3, maxLength: 200 },
      device: { type: 'string', minLength: 1, maxLength: 128 },
      duration: { type: 'integer', minimum: 1, maximum: 1440 },
      type: { type: 'string', minLength: 1, maxLength: 200 }
    }, ...(listing ? {} : { required: ['service', 'bundleName'] }) },
    outputSchema: {}, effect: listing ? 'read' : 'capture',
    requiredCapabilities: [listing ? 'testing.list' : 'testing.run'],
    timeoutMs: listing ? 60000 : 1800000, outputLimit: 512 * 1024,
    resourceLocks: listing ? [] : ['devices']
  };
  const binding = listing ? undefined : {
    projectRoot: await fs.realpath(root), targets: [await fs.realpath(root)],
    executableHash: snapshot.identity, configRevision: revision, verify
  };
  return { descriptor, ...(binding ? { binding } : {}), handler: async (args, runSignal) => {
    await verify();
    if (listing) {
      const capability = await resolver.capability(snapshot, 'testing.list', runSignal);
      if (!capability.available) throw Error('TESTING_UNAVAILABLE');
      const result = await resolver.cli(snapshot, testingListArguments(), root, runSignal, { timeoutMs: 60000 });
      const text = redact(`${result.stdout}\n${result.stderr}`).trim().slice(0, MAX_STDOUT);
      const rows = parseTestingList(result.stdout);
      const reason = clientReason(text);
      // A missing client is a capability gap, not a QualLens failure: keep the
      // client's own message instead of collapsing it into a generic error.
      if (result.status !== 'completed') {
        return { data: { services: rows, output: text, toolchainIdentity: snapshot.identity },
          status: 'incomplete' as const,
          missing: [reason ?? 'testing list 未完成；确认已安装 DevEco Testing 客户端并登录 devecocli'] };
      }
      if (result.truncated) throw Error('TESTING_LIST_TRUNCATED');
      return { data: { services: rows, output: text,
        installed: rows.filter(row => /install/i.test(row.status) && !/not/i.test(row.status)).length,
        toolchainIdentity: snapshot.identity },
      status: rows.length ? 'completed' as const : 'incomplete' as const,
      missing: rows.length ? [] : [reason ?? 'testing list 未返回服务行；确认已登录 devecocli 且客户端已安装'] };
    }
    const options = args as unknown as TestingRunToolOptions;
    const capability = await resolver.capability(snapshot, 'testing.run', runSignal);
    if (!capability.available) throw Error('TESTING_UNAVAILABLE');
    const listed = await resolver.cli(snapshot, deviceListArguments(), root, runSignal, { timeoutMs: DEVICE_LIST_TIMEOUT_MS });
    if (listed.status !== 'completed' || listed.truncated)
      throw Error(`DEVICE_LIST_FAILED: ${listed.status}${listed.exitCode === null ? '' : ` / ${listed.exitCode}`}`);
    const devices = parseDeviceList(listed.stdout);
    if (!devices.length) return { data: { service: options.service, device: null }, status: 'failed' as const,
      missing: ['没有已连接设备或运行中的模拟器；先连接真机后重试'] };
    const device = selectDevice(devices, options.device, true);
    const serial = device.serial ?? device.name;
    const command = testingRunArguments({ service: options.service, bundleName: options.bundleName, device: serial,
      ...(options.duration !== undefined ? { duration: options.duration } : {}),
      ...(options.type !== undefined ? { type: options.type } : {}) });
    const timeoutMs = Math.min(1800000, ((options.duration ?? 10) * 60_000) + 180_000);
    const result = await resolver.cli(snapshot, command, root, runSignal, { timeoutMs, outputLimit: 256 * 1024 });
    const text = `${result.stdout}\n${result.stderr}`;
    const parsed = parseTestingRun(text);
    const files = parsed.reportDir ? await reportFiles(parsed.reportDir) : [];
    const reason = clientReason(redact(text));
    // The client exits 1 when it is not installed or not logged in; that is an
    // unavailable capability, not a failed test service.
    const unavailable = result.status !== 'completed' && !parsed.hasError && parsed.errorCode === undefined &&
      reason !== undefined && /未找到|未安装|未登录|login|DEVECO_TESTING_HOME|not found/i.test(reason);
    const failed = !unavailable && (result.status !== 'completed' || parsed.hasError || parsed.errorCode !== undefined);
    const conclusion = unavailable ? 'incomplete' : failed ? 'failed' : parsed.reportGenerated ? 'inconclusive' : 'incomplete';
    const missing: string[] = [];
    if (unavailable) missing.push(reason!);
    else if (failed) missing.push(parsed.errorCode ? `检测服务返回错误 ${parsed.errorCode}` : '检测服务执行失败');
    else if (parsed.reportGenerated) missing.push('报告已生成，但服务结论需读取报告；退出码 0 不能判定通过');
    else missing.push('未检测到 [REPORT] 报告目录；本次结果不能判定通过');
    return { data: { service: options.service, device: { name: device.name, serial: device.serial, kind: device.kind },
      bundleName: options.bundleName, conclusion,
      ...(parsed.taskId ? { taskId: parsed.taskId } : {}),
      ...(parsed.reportDir ? { reportDir: parsed.reportDir } : {}),
      ...(parsed.errorCode ? { errorCode: parsed.errorCode } : {}),
      reportFiles: files, exitCode: result.exitCode,
      output: redact(text).slice(-MAX_STDOUT), toolchainIdentity: snapshot.identity },
    status: failed ? 'failed' as const : 'incomplete' as const, missing, exitCode: result.exitCode,
    truncated: result.truncated };
  } };
}
