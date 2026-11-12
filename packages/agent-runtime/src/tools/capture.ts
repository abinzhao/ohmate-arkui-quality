import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { CORE_VERSION, type ToolDescriptor } from '@quallens/contracts';
import { parseDeviceList, selectDevice, type ToolchainResolver, type ToolchainSnapshot } from '@quallens/toolchain';
import type { RegisteredTool } from './toolchain.js';

const string = (maxLength: number) => ({ type: 'string', minLength: 1, maxLength });
export interface CaptureOptions {
  device?: string; product?: string; module?: string; ability?: string; labels?: string[]; launch?: boolean;
}

interface Bounds { x: number; y: number }
/** 递归查找带文本的布局节点，返回中心点；坐标只来自本次 dumpLayout。 */
export function findNodeCenter(value: unknown, label: string): Bounds | undefined {
  const wanted = label.trim();
  if (!wanted || !value || typeof value !== 'object') return undefined;
  if (Array.isArray(value)) {
    for (const item of value) { const hit = findNodeCenter(item, wanted); if (hit) return hit; }
    return undefined;
  }
  const node = value as Record<string, unknown>, attributes = (node.attributes ?? {}) as Record<string, unknown>;
  const text = [node.text, node.label, attributes.text, attributes.content, attributes.description]
    .find(item => typeof item === 'string') as string | undefined;
  const raw = (node.bounds ?? attributes.bounds ?? attributes.boundsRect) as string | undefined;
  if (text && text.includes(wanted) && typeof raw === 'string') {
    const numbers = raw.match(/-?\d+/g)?.map(Number) ?? [];
    if (numbers.length >= 4) return { x: Math.round((numbers[0] + numbers[2]) / 2), y: Math.round((numbers[1] + numbers[3]) / 2) };
  }
  for (const child of Object.values(node)) {
    if (child && typeof child === 'object') { const hit = findNodeCenter(child, wanted); if (hit) return hit; }
  }
  return undefined;
}

/** 一键抓图：固定 devecocli 子命令，不暴露任意 shell；截图落在工程受管目录。 */
export async function prepareCaptureTool(root: string, resolver: ToolchainResolver, snapshot: ToolchainSnapshot,
  revision: number, verify: () => Promise<void>, signal: AbortSignal): Promise<RegisteredTool> {
  const descriptor: ToolDescriptor = {
    id: 'device.capture', version: CORE_VERSION,
    description: '在已连接设备或运行中的模拟器上重装并启动应用，抓取首屏/权限弹窗与指定入口截图；不做上传',
    inputSchema: { type: 'object', additionalProperties: false, properties: {
      device: string(128), product: string(64), module: string(64), ability: string(128),
      launch: { type: 'boolean' },
      labels: { type: 'array', maxItems: 8, items: string(64) }
    } },
    outputSchema: {}, effect: 'capture', requiredCapabilities: ['device.list'], timeoutMs: 300000,
    outputLimit: 1024 * 1024, resourceLocks: ['devices']
  };
  return { descriptor, binding: { projectRoot: await fs.realpath(root), targets: [await fs.realpath(root)],
    executableHash: snapshot.identity, configRevision: revision, verify },
  handler: async (args, runSignal) => {
    await verify();
    const options = args as CaptureOptions;
    const listed = await resolver.cli(snapshot, ['device', 'list', '--format', 'json'], root, runSignal);
    if (listed.status !== 'completed' || listed.truncated) throw Error('DEVICE_LIST_FAILED');
    const devices = parseDeviceList(listed.stdout);
    if (!devices.length) return { data: { files: [], device: null }, status: 'failed' as const,
      missing: ['没有已连接设备或运行中的模拟器；先启动模拟器或连接真机后重试'] };
    const device = selectDevice(devices, options.device, true);
    const directory = path.join(root, '.quallens', 'captures', randomUUID());
    await fs.mkdir(directory, { recursive: true, mode: 0o700 });
    const files: { file: string; bytes: number; kind: string }[] = [];
    const shoot = async (name: string, kind: string) => {
      const target = path.join(directory, `${name}.png`);
      const result = await resolver.cli(snapshot, ['ui', 'screenshot', '--device', device.serial ?? device.name,
        '--path', target], root, runSignal, { timeoutMs: 60000 });
      if (result.status !== 'completed') throw Error(`DEVICE_SCREENSHOT_FAILED: ${name}`);
      const stat = await fs.stat(target).catch(() => undefined);
      if (!stat || stat.size < 1024) throw Error(`DEVICE_SCREENSHOT_EMPTY: ${name}`);
      files.push({ file: path.relative(root, target).replaceAll('\\', '/'), bytes: stat.size, kind });
    };
    const missing: string[] = [];
    if (options.launch !== false) {
      const launch = await resolver.cli(snapshot, ['run', '--skip-build', '--uninstall', '--device', device.serial ?? device.name,
        ...(options.product ? ['--product', options.product] : []), ...(options.module ? ['--module', options.module] : []),
        ...(options.ability ? ['--ability', options.ability] : [])], root, runSignal, { timeoutMs: 180000 });
      if (launch.status !== 'completed') missing.push('应用启动未完成；首屏截图可能不是目标应用');
      await delay(2500, undefined, { signal: runSignal });
    }
    await shoot('01-first-launch', 'permission-or-home');
    for (const [index, label] of (options.labels ?? []).entries()) {
      runSignal.throwIfAborted();
      const layout = await resolver.cli(snapshot, ['ui', 'layout', '--device', device.serial ?? device.name, '--format', 'json'],
        root, runSignal, { timeoutMs: 60000 });
      if (layout.status !== 'completed') { missing.push(`未取得布局，跳过入口“${label}”`); continue; }
      let parsed: unknown;
      try { parsed = JSON.parse(layout.stdout); } catch { missing.push(`布局不是 JSON，跳过入口“${label}”`); continue; }
      const center = findNodeCenter(parsed, label);
      if (!center) { missing.push(`布局中未找到“${label}”，跳过`); continue; }
      const click = await resolver.cli(snapshot, ['ui', 'click', '--device', device.serial ?? device.name,
        String(center.x), String(center.y)], root, runSignal, { timeoutMs: 30000 });
      if (click.status !== 'completed') { missing.push(`点击“${label}”失败`); continue; }
      await delay(1500, undefined, { signal: runSignal });
      await shoot(`${String(index + 2).padStart(2, '0')}-${label.replace(/[^\w\u4e00-\u9fa5-]/g, '_').slice(0, 24)}`, label);
    }
    return { data: { device: { name: device.name, serial: device.serial, kind: device.kind },
      directory: path.relative(root, directory).replaceAll('\\', '/'), files, toolchainIdentity: snapshot.identity },
      status: missing.length ? 'incomplete' as const : 'completed' as const, missing };
  } };
}
