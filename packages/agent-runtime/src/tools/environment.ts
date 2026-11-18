import fs from 'node:fs/promises';
import { CORE_VERSION, type ToolDescriptor } from '@quallens/contracts';
import { redact } from '@quallens/core';
import { parseDeviceList, selectDevice, deviceListArguments, DEVICE_LIST_TIMEOUT_MS,
  parseEmulatorList, networkSimArguments, locationArguments, emulatorCreateArguments,
  type ToolchainResolver, type ToolchainSnapshot } from '@quallens/toolchain';
import type { RegisteredTool } from './toolchain.js';

export type EnvironmentAction = 'network-start' | 'network-stop' | 'network-list' | 'location-set' | 'location-clear';

export interface EnvironmentOptions {
  action: EnvironmentAction;
  device?: string;
  scenarioId?: number;
  latitude?: number;
  longitude?: number;
}

const MAX_OUTPUT = 4000;

async function connectedDevice(resolver: ToolchainResolver, snapshot: ToolchainSnapshot, root: string,
  signal: AbortSignal, selected?: string) {
  const listed = await resolver.cli(snapshot, deviceListArguments(), root, signal, { timeoutMs: DEVICE_LIST_TIMEOUT_MS });
  if (listed.status !== 'completed' || listed.truncated)
    throw Error(`DEVICE_LIST_FAILED: ${listed.status}${listed.exitCode === null ? '' : ` / ${listed.exitCode}`}`);
  const devices = parseDeviceList(listed.stdout);
  if (!devices.length) throw Error('NO_DEVICE');
  const device = selectDevice(devices, selected, true);
  return { device, serial: device.serial ?? device.name };
}

/**
 * Weak-network and mocked-location controls.
 *
 * These change device-wide state, so every action reports exactly what it ran
 * and leaves restoring to the caller (verification restores automatically).
 */
export async function prepareEnvironmentTool(root: string, resolver: ToolchainResolver,
  snapshot: ToolchainSnapshot, revision: number, verify: () => Promise<void>, signal: AbortSignal):
Promise<RegisteredTool> {
  const descriptor: ToolDescriptor = {
    id: 'device.environment', version: CORE_VERSION,
    description: '设置设备弱网场景或模拟定位，并列出可用弱网场景；这些是设备全局状态，恢复需显式 stop/clear',
    inputSchema: { type: 'object', additionalProperties: false, required: ['action'], properties: {
      action: { type: 'string', enum: ['network-start', 'network-stop', 'network-list', 'location-set', 'location-clear'] },
      device: { type: 'string', minLength: 1, maxLength: 128 },
      scenarioId: { type: 'integer', minimum: 1, maximum: 9999 },
      latitude: { type: 'number', minimum: -90, maximum: 90 },
      longitude: { type: 'number', minimum: -180, maximum: 180 }
    } },
    outputSchema: {}, effect: 'capture', requiredCapabilities: ['device.networksim'],
    timeoutMs: 120000, outputLimit: 256 * 1024, resourceLocks: ['devices']
  };
  const projectRoot = await fs.realpath(root);
  return { descriptor, binding: { projectRoot, targets: [projectRoot],
    executableHash: snapshot.identity, configRevision: revision, verify },
  handler: async (args, runSignal) => {
    await verify();
    const options = args as unknown as EnvironmentOptions;
    const network = options.action.startsWith('network');
    const capability = await resolver.capability(snapshot, network ? 'device.networksim' : 'device.location', runSignal);
    if (!capability.available) throw Error('DEVICE_CAPABILITY_UNAVAILABLE');
    const { device, serial } = await connectedDevice(resolver, snapshot, root, runSignal, options.device);
    const command = network
      ? networkSimArguments({ action: options.action === 'network-start' ? 'start' :
        options.action === 'network-stop' ? 'stop' : 'list', device: serial, ...(options.scenarioId !== undefined ? { id: options.scenarioId } : {}) })
      : locationArguments({ action: options.action === 'location-set' ? 'set' : 'clear', device: serial,
        ...(options.latitude !== undefined ? { latitude: options.latitude } : {}),
        ...(options.longitude !== undefined ? { longitude: options.longitude } : {}) });
    const result = await resolver.cli(snapshot, command, root, runSignal, { timeoutMs: 60000, outputLimit: 128 * 1024 });
    const text = redact(`${result.stdout}\n${result.stderr}`).trim().slice(0, MAX_OUTPUT);
    return { data: { action: options.action, device: { name: device.name, serial: device.serial, kind: device.kind },
      output: text, toolchainIdentity: snapshot.identity },
    status: result.status === 'completed' && !result.truncated ? 'completed' as const : 'incomplete' as const,
    exitCode: result.exitCode, truncated: result.truncated,
    missing: result.status === 'completed' ? [] : [`${options.action} 未完成；设备环境状态未知`] };
  } };
}

/** Create an emulator from an already-downloaded image; never downloads images itself. */
export async function prepareEmulatorCreateTool(root: string, resolver: ToolchainResolver,
  snapshot: ToolchainSnapshot, revision: number, verify: () => Promise<void>, signal: AbortSignal):
Promise<RegisteredTool> {
  const descriptor: ToolDescriptor = {
    id: 'emulator.create', version: CORE_VERSION,
    description: '用本地已下载的系统镜像创建模拟器实例；不下载镜像，不修改已有实例',
    inputSchema: { type: 'object', additionalProperties: false, required: ['name', 'imageRoot'], properties: {
      name: { type: 'string', minLength: 1, maxLength: 200 },
      imageRoot: { type: 'string', minLength: 1, maxLength: 1024 },
      screenProfile: { type: 'string', minLength: 1, maxLength: 64 },
      storage: { type: 'integer', minimum: 2, maximum: 1023 },
      memory: { type: 'integer', minimum: 2, maximum: 32 },
      force: { type: 'boolean' }
    } },
    outputSchema: {}, effect: 'capture', requiredCapabilities: ['emulator.create'],
    timeoutMs: 600000, outputLimit: 256 * 1024, resourceLocks: ['devices']
  };
  const projectRoot = await fs.realpath(root);
  return { descriptor, binding: { projectRoot, targets: [projectRoot],
    executableHash: snapshot.identity, configRevision: revision, verify },
  handler: async (args, runSignal) => {
    await verify();
    const options = args as unknown as { name: string; imageRoot: string; screenProfile?: string; storage?: number;
      memory?: number; force?: boolean };
    const capability = await resolver.capability(snapshot, 'emulator.create', runSignal);
    if (!capability.available) throw Error('DEVICE_CAPABILITY_UNAVAILABLE');
    const command = emulatorCreateArguments(options);
    const result = await resolver.cli(snapshot, command, root, runSignal, { timeoutMs: 600000, outputLimit: 128 * 1024 });
    const text = redact(`${result.stdout}\n${result.stderr}`).trim().slice(0, MAX_OUTPUT);
    const listed = await resolver.cli(snapshot, ['emulator', 'list', '--format', 'json'], root, runSignal, { timeoutMs: 30000 });
    let created = false;
    if (listed.status === 'completed') {
      try { created = parseEmulatorList(listed.stdout).some(item => item.name === options.name); } catch { /* unreadable catalog */ }
    }
    return { data: { name: options.name, created, output: text, toolchainIdentity: snapshot.identity },
      status: result.status === 'completed' && created ? 'completed' as const : 'incomplete' as const,
      exitCode: result.exitCode, truncated: result.truncated,
      missing: created ? [] : ['未在模拟器列表中确认新实例；先重新列举，不要盲重试'] };
  } };
}

/** Read-only weak-network catalog: listing scenario ids must not need a device write approval. */
export async function prepareNetworkListTool(root: string, resolver: ToolchainResolver,
  snapshot: ToolchainSnapshot, revision: number, verify: () => Promise<void>, signal: AbortSignal):
Promise<RegisteredTool> {
  const descriptor: ToolDescriptor = {
    id: 'device.networkList', version: CORE_VERSION,
    description: '列出设备可用弱网场景与场景 ID；只读，不启用任何场景',
    inputSchema: { type: 'object', additionalProperties: false, properties: {
      device: { type: 'string', minLength: 1, maxLength: 128 }
    } },
    outputSchema: {}, effect: 'read', requiredCapabilities: ['device.networksim'],
    timeoutMs: 60000, outputLimit: 128 * 1024, resourceLocks: []
  };
  return { descriptor, handler: async (args, runSignal) => {
    await verify();
    const capability = await resolver.capability(snapshot, 'device.networksim', runSignal);
    if (!capability.available) throw Error('DEVICE_CAPABILITY_UNAVAILABLE');
    const selected = (args as { device?: string }).device;
    const { device, serial } = await connectedDevice(resolver, snapshot, root, runSignal, selected);
    const result = await resolver.cli(snapshot, networkSimArguments({ action: 'list', device: serial }),
      root, runSignal, { timeoutMs: 60000, outputLimit: 128 * 1024 });
    return { data: { device: { name: device.name, serial: device.serial, kind: device.kind },
      output: redact(`${result.stdout}\n${result.stderr}`).trim().slice(0, MAX_OUTPUT),
      toolchainIdentity: snapshot.identity },
    status: result.status === 'completed' && !result.truncated ? 'completed' as const : 'incomplete' as const,
    exitCode: result.exitCode, truncated: result.truncated,
    missing: result.status === 'completed' ? [] : ['未取得弱网场景列表；确认设备支持 network-sim'] };
  } };
}
