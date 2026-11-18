import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { CORE_VERSION, type ToolDescriptor } from '@quallens/contracts';
import { parseDeviceList, selectDevice, deviceListArguments, DEVICE_LIST_TIMEOUT_MS,
  type ToolchainResolver, type ToolchainSnapshot } from '@quallens/toolchain';
import type { RegisteredTool } from './toolchain.js';
import { settleLayout, waitForSelector } from './device-wait.js';

const string = (maxLength: number) => ({ type: 'string', minLength: 1, maxLength });
export interface CaptureOptions {
  device?: string; product?: string; module?: string; ability?: string; labels?: string[]; launch?: boolean;
  record?: boolean;
  /** 默认复用已安装的应用；只有显式要求时才卸载重装，否则系统隐私弹窗每次都会重新出现。 */
  reinstall?: boolean;
}

interface Bounds { x: number; y: number }
/** The CLI now emits bounds as [x1,y1,x2,y2]; keep string compatibility for older hosts. */
export function centerFromBounds(raw: unknown): Bounds | undefined {
  if (Array.isArray(raw) && raw.length >= 4) {
    const values = raw.slice(0, 4).map(Number);
    if (values.every(Number.isFinite)) return { x: Math.round((values[0]! + values[2]!) / 2), y: Math.round((values[1]! + values[3]!) / 2) };
  }
  if (typeof raw === 'string') {
    const numbers = raw.match(/-?\d+/g)?.map(Number) ?? [];
    if (numbers.length >= 4) return { x: Math.round((numbers[0]! + numbers[2]!) / 2), y: Math.round((numbers[1]! + numbers[3]!) / 2) };
  }
  return undefined;
}
/** 递归查找带文本的布局节点，返回中心点；坐标只来自本次 dumpLayout。 */
export function findNodeCenter(value: unknown, label: string): Bounds | undefined {
  const wanted = label.trim();
  if (!wanted || !value || typeof value !== 'object') return undefined;
  if (Array.isArray(value)) {
    for (const item of value) { const hit = findNodeCenter(item, wanted); if (hit) return hit; }
    return undefined;
  }
  const node = value as Record<string, unknown>, attributes = (node.attributes ?? {}) as Record<string, unknown>;
  const text = [node.text, node.label, node.desc, attributes.text, attributes.content, attributes.description]
    .find(item => typeof item === 'string') as string | undefined;
  const raw = node.bounds ?? attributes.bounds ?? attributes.boundsRect ?? node.rect;
  if (text && text.includes(wanted)) {
    const center = centerFromBounds(raw);
    if (center) return center;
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
    description: '在已连接设备或运行中的模拟器上启动应用并抓取首屏/权限弹窗与指定入口截图，可选重装与真机录屏；不做上传',
    inputSchema: { type: 'object', additionalProperties: false, properties: {
      device: string(128), product: string(64), module: string(64), ability: string(128),
      launch: { type: 'boolean' },
      labels: { type: 'array', maxItems: 8, items: string(64) },
      record: { type: 'boolean' },
      reinstall: { type: 'boolean' }
    } },
    outputSchema: {}, effect: 'capture', requiredCapabilities: ['device.list'], timeoutMs: 300000,
    outputLimit: 1024 * 1024, resourceLocks: ['devices']
  };
  return { descriptor, binding: { projectRoot: await fs.realpath(root), targets: [await fs.realpath(root)],
    executableHash: snapshot.identity, configRevision: revision, verify },
  handler: async (args, runSignal) => {
    await verify();
    const options = args as CaptureOptions;
    const listed = await resolver.cli(snapshot, deviceListArguments(), root, runSignal, { timeoutMs: DEVICE_LIST_TIMEOUT_MS });
    if (listed.status !== 'completed' || listed.truncated)
      throw Error(`DEVICE_LIST_FAILED: ${listed.status}${listed.exitCode === null ? '' : ` / ${listed.exitCode}`}`);
    const devices = parseDeviceList(listed.stdout);
    if (!devices.length) return { data: { files: [], device: null }, status: 'failed' as const,
      missing: ['没有已连接设备或运行中的模拟器；先启动模拟器或连接真机后重试'] };
    const device = selectDevice(devices, options.device, true);
    const serial = device.serial ?? device.name;
    // `emulator start` can return before the UI stack is ready. Probe the
    // layout endpoint before the first screenshot instead of failing the whole
    // capture with DEVICE_SCREENSHOT_FAILED on a just-booted emulator.
    if (device.kind === 'emulator') {
      const deadline = Date.now() + 120000;
      let ready = false;
      while (Date.now() < deadline) {
        runSignal.throwIfAborted();
        const probe = await resolver.cli(snapshot, ['ui', 'layout', '--device', serial, '--format', 'json'],
          root, runSignal, { timeoutMs: 15000 });
        // 只要布局服务应答就算就绪：空布局（{}）是合法的，内容非空不是启动完成的判据。
        if (probe.status === 'completed') { ready = true; break; }
        await delay(3000, undefined, { signal: runSignal });
      }
      if (!ready) throw Error('DEVICE_EMULATOR_NOT_READY');
    }
    const directory = path.join(root, '.quallens', 'captures', randomUUID());
    await fs.mkdir(directory, { recursive: true, mode: 0o700 });
    const files: { file: string; bytes: number; kind: string }[] = [];
    const missing: string[] = [];
    const shoot = async (name: string, kind: string) => {
      const target = path.join(directory, `${name}.png`);
      const result = await resolver.cli(snapshot, ['ui', 'screenshot', '--device', device.serial ?? device.name,
        '--path', target], root, runSignal, { timeoutMs: 60000 });
      if (result.status !== 'completed') throw Error(`DEVICE_SCREENSHOT_FAILED: ${name}`);
      const stat = await fs.stat(target).catch(() => undefined);
      if (!stat || stat.size < 1024) throw Error(`DEVICE_SCREENSHOT_EMPTY: ${name}`);
      files.push({ file: path.relative(root, target).replaceAll('\\', '/'), bytes: stat.size, kind });
    };
    let recording: string | undefined;
    if (options.record === true) {
      if (device.kind !== 'device') missing.push('仅真机支持 ui screenrecord；本次未录制');
      else {
        const capability = await resolver.capability(snapshot, 'ui.screenrecord', signal);
        if (!capability.available) missing.push('当前 DevEco CLI 不支持 ui screenrecord；本次未录制');
        else {
          recording = path.join(directory, 'recording.mp4');
          const started = await resolver.cli(snapshot, ['ui', 'screenrecord', 'start', '--device', serial,
            '--path', recording], root, runSignal, { timeoutMs: 60000 });
          if (started.status !== 'completed') { recording = undefined; missing.push('开始录屏失败；本次未录制'); }
        }
      }
    }
    try {
      if (options.launch !== false) {
        const launch = await resolver.cli(snapshot, ['run', '--skip-build',
          ...(options.reinstall === true ? ['--uninstall'] : []), '--device', device.serial ?? device.name,
          ...(options.product ? ['--product', options.product] : []), ...(options.module ? ['--module', options.module] : []),
          ...(options.ability ? ['--ability', options.ability] : [])], root, runSignal, { timeoutMs: 180000 });
        const launchText = `${launch.stdout}\n${launch.stderr}`;
        if (/Smoke:\s*FAIL_CRASH/i.test(launchText)) missing.push('应用启动后崩溃；已保留崩溃日志，首屏截图可能不可用');
        else if (/Smoke:\s*FAIL_BLANK/i.test(launchText)) missing.push('应用启动后空白屏；已保留空白截图');
        if (launch.status !== 'completed') missing.push('应用启动未完成；首屏截图可能不是目标应用');
        await settleLayout(resolver, snapshot, device.serial ?? device.name, root, runSignal, 12000);
      }
      await shoot('01-first-launch', 'permission-or-home');
      for (const [index, label] of (options.labels ?? []).entries()) {
        runSignal.throwIfAborted();
        const selector = `base64=${Buffer.from(`text*=${label}`, 'utf8').toString('base64')}`;
        let center: Bounds | undefined, nodeId: string | undefined;
        await waitForSelector(resolver, snapshot, device.serial ?? device.name, root, runSignal, selector);
        const found = await resolver.cli(snapshot, ['ui', 'find', selector, '--device', device.serial ?? device.name,
          '--timeout', '8000', '--format', 'json'], root, runSignal, { timeoutMs: 15000 });
        if (found.status === 'completed' && !found.truncated) {
          try {
            const match = JSON.parse(found.stdout) as { id?: unknown; bounds?: unknown };
            if (typeof match.id === 'string' && match.id) nodeId = match.id;
            center = centerFromBounds(match.bounds);
          } catch { /* fall back to layout dump */ }
        }
        if (!center && !nodeId) {
          const layout = await resolver.cli(snapshot, ['ui', 'layout', '--device', device.serial ?? device.name, '--format', 'json'],
            root, runSignal, { timeoutMs: 60000 });
          if (layout.status !== 'completed') { missing.push(`未取得布局，跳过入口“${label}”`); continue; }
          let parsed: unknown;
          try { parsed = JSON.parse(layout.stdout); } catch { missing.push(`布局不是 JSON，跳过入口“${label}”`); continue; }
          center = findNodeCenter(parsed, label);
        }
        if (!center && !nodeId) { missing.push(`未找到“${label}”，跳过`); continue; }
        const click = await resolver.cli(snapshot, nodeId ? ['ui', 'click', '--device', device.serial ?? device.name,
          '--id', nodeId] : ['ui', 'click', '--device', device.serial ?? device.name, String(center!.x), String(center!.y)],
          root, runSignal, { timeoutMs: 30000 });
        if (click.status !== 'completed') { missing.push(`点击“${label}”失败`); continue; }
        await settleLayout(resolver, snapshot, device.serial ?? device.name, root, runSignal);
        await shoot(`${String(index + 2).padStart(2, '0')}-${label.replace(/[^\w\u4e00-\u9fa5-]/g, '_').slice(0, 24)}`, label);
      }
    } finally {
      if (recording) {
        try {
          const stopped = await resolver.cli(snapshot, ['ui', 'screenrecord', 'stop', '--device', serial], root, runSignal,
            { timeoutMs: 120000 });
          const stat = await fs.stat(recording).catch(() => undefined);
          if (stopped.status !== 'completed' || !stat || stat.size < 1024) missing.push('录屏未保存');
          else files.push({ file: path.relative(root, recording).replaceAll('\\', '/'), bytes: stat.size, kind: 'recording' });
        } catch { missing.push('录屏未保存'); }
      }
    }
    return { data: { device: { name: device.name, serial: device.serial, kind: device.kind },
      directory: path.relative(root, directory).replaceAll('\\', '/'), files, toolchainIdentity: snapshot.identity },
      status: missing.length ? 'incomplete' as const : 'completed' as const, missing };
  } };
}
