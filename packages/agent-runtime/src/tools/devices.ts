import fs from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { contentHash, stableHash, CORE_VERSION, type ToolDescriptor, type Evidence } from '@quallens/contracts';
import { redact } from '@quallens/core';
import { ToolchainResolver, parseDeviceList, selectDevice, parseEmulatorList, emulatorArguments, deviceListArguments,
  DEVICE_LIST_TIMEOUT_MS, logArguments, type ToolchainSnapshot, type LogOptions, type Capability } from '@quallens/toolchain';
import type { RegisteredTool } from './toolchain.js';

const number = (minimum: number, maximum: number) => ({ type: 'integer', minimum, maximum });
const string = (maxLength: number) => ({ type: 'string', minLength: 1, maxLength });
export async function prepareDeviceTool(id: string, root: string, resolver: ToolchainResolver, snapshot: ToolchainSnapshot,
  revision: number, verify: () => Promise<void>, signal: AbortSignal): Promise<RegisteredTool> {
  const capture = id === 'device.logs', listing = id === 'emulator.list';
  if (!capture && !listing && !['emulator.start', 'emulator.stop'].includes(id)) throw Error('TOOL_DENIED');
  const capability = capture ? 'log' : id as Capability;
  if (!(await resolver.capability(snapshot, capability, signal)).available) throw Error('DEVICE_CAPABILITY_UNAVAILABLE');
  const descriptor: ToolDescriptor = {
    id, version: CORE_VERSION, description: capture ? '采集指定设备/应用的脱敏日志；持续观察最多300秒，不证明性能或根因' :
      listing ? '列出现有模拟器实例' : '启动/停止指定已有模拟器；不创建、不下载、不清除数据',
    inputSchema: { type: 'object', additionalProperties: false, properties: capture ? {
      device: string(128), bundleName: string(200), level: { enum: ['D', 'I', 'W', 'E', 'F'] },
      fromSeconds: number(1, 86400), toSeconds: number(0, 86399), tail: number(1, 2000), followSeconds: number(0, 300)
    } : listing ? {} : { name: string(200) }, required: capture ? ['device', 'bundleName'] : listing ? [] : ['name'] },
    outputSchema: {}, effect: listing ? 'read' : 'capture', requiredCapabilities: [id],
    timeoutMs: capture ? 315000 : listing ? 30000 : 150000, outputLimit: 1024 * 1024,
    resourceLocks: listing ? [] : ['devices']
  };
  const list = async (signal: AbortSignal) => {
    const result = await resolver.cli(snapshot, ['emulator', 'list', '--format', 'json'], root, signal);
    if (result.status !== 'completed' || result.truncated) throw Error('EMULATOR_LIST_FAILED');
    return parseEmulatorList(result.stdout);
  };
  return { descriptor, binding: listing ? undefined : {
    projectRoot: await fs.realpath(root), targets: [await fs.realpath(root)],
    executableHash: snapshot.identity, configRevision: revision, verify
  }, handler: async (args, signal) => {
    await verify();
    if (listing) return { data: { instances: await list(signal), toolchainIdentity: snapshot.identity } };
    if (!capture) {
      const action = id === 'emulator.start' ? 'start' : 'stop';
      const command = emulatorArguments(await list(signal), action, args.name as string);
      const actionDeadline = Date.now() + 120000;
      const result = await resolver.cli(snapshot, command, root, signal, { timeoutMs: 120000 });
      const expected = action === 'start' ? 'running' : 'stopped';
      let after = signal.aborted ? null : await list(signal);
      // The official stop command can return before its emulator process has exited.
      // Observe the catalog only; never replay the side effect while it is settling.
      const deadline = Math.min(Date.now() + 60000, actionDeadline);
      while (result.status === 'completed' && after?.find(d => d.name === args.name)?.status !== expected &&
        Date.now() < deadline) {
        await delay(1000, undefined, { signal });
        after = await list(signal);
      }
      const confirmed = after?.find(d => d.name === args.name)?.status === expected;
      return { data: { name: args.name, action, statusAfter: after?.find(d => d.name === args.name)?.status ?? 'unknown',
        stdout: redact(result.stdout), stderr: redact(result.stderr), toolchainIdentity: snapshot.identity },
      status: result.status === 'cancelled' ? 'cancelled' : result.status !== 'completed' ? 'failed' : confirmed ? 'completed' : 'incomplete',
      exitCode: result.exitCode, truncated: result.truncated, missing: confirmed ? [] : ['实例终态未确认；先重新列举，不能盲重试'] };
    }
    const options = args as unknown as LogOptions, command = logArguments(options);
    const caps = await resolver.capability(snapshot, 'log', signal);
    if (options.followSeconds && !caps.flags.includes('--follow')) throw Error('LOG_FOLLOW_UNAVAILABLE');
    const connected = await resolver.cli(snapshot, deviceListArguments(), root, signal, { timeoutMs: DEVICE_LIST_TIMEOUT_MS });
    if (connected.status !== 'completed' || connected.truncated)
      throw Error(`DEVICE_LIST_FAILED: ${connected.status}${connected.exitCode === null ? '' : ` / ${connected.exitCode}`}`);
    const device = selectDevice(parseDeviceList(connected.stdout), options.device, true);
    const startedAt = new Date().toISOString();
    const result = await resolver.cli(snapshot, command, root, signal, {
      timeoutMs: options.followSeconds ? options.followSeconds * 1000 : 30000, outputLimit: 256 * 1024
    });
    const text = redact(result.stdout), stderr = redact(result.stderr);
    const durationReached = !!options.followSeconds && result.status === 'timedOut';
    const status = result.status === 'cancelled' ? 'cancelled' :
      (result.status === 'completed' || durationReached) ? result.truncated ? 'incomplete' : 'completed' : 'failed';
    const missing = [...(result.truncated ? ['日志达到256KiB输出上限'] : []),
      ...(!text.trim() ? ['指定范围内无日志正文；不能据此认定应用无故障'] : []),
      ...(status === 'failed' ? ['日志采集失败'] : [])];
    const evidence: Evidence = {
      id: `hilog-${stableHash([startedAt, args, snapshot.identity]).slice(0, 20)}`, source: 'devecocli log',
      sourceVersion: snapshot.tools.cli?.version ?? 'unknown', inputHash: stableHash(args), contentHash: contentHash(text),
      createdAt: startedAt, environment: { toolchainIdentity: snapshot.identity, device: device.serial, kind: device.kind,
        bundleName: options.bundleName, filters: args, startedAt, finishedAt: new Date().toISOString(),
        durationReached, redacted: true, truncated: result.truncated },
      result: text, missing
    };
    return { data: { evidence, stderr, durationMs: result.durationMs }, evidence: [evidence],
      citationIds: [evidence.id], status, exitCode: result.exitCode, truncated: result.truncated, missing };
  } };
}
