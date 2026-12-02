import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { CORE_VERSION, type ToolDescriptor } from '@quallens/contracts';
import { parseDeviceList, selectDevice, deviceListArguments, DEVICE_LIST_TIMEOUT_MS, toolchainCapabilities,
  type ToolchainResolver, type ToolchainSnapshot } from '@quallens/toolchain';
import type { RegisteredTool } from './toolchain.js';
import { launchSigningIssue, layoutSignature, settleLayout, waitForSelector } from './device-wait.js';
import { applyCaptureGuards, pressBack, readViewmode, resetAppState, setViewmode, wakeDevice,
  type ResetStateMode, type ThemeMode, type ThemeSelection } from './device-state.js';
import { projectBundleName } from './bundle.js';
import { meanLuminance } from './screenshot-luma.js';

const string = (maxLength: number) => ({ type: 'string', minLength: 1, maxLength });
export type CaptureTheme = ThemeSelection;
export interface CaptureOptions {
  device?: string; display?: string; product?: string; module?: string; ability?: string; labels?: string[]; launch?: boolean;
  record?: boolean;
  /** 默认复用已安装的应用；只有显式要求时才卸载重装，否则系统隐私弹窗每次都会重新出现。 */
  reinstall?: boolean;
  /** 浅色/深色采集：`both` 先浅后深，结束后恢复设备原主题。 */
  theme?: CaptureTheme;
  /** 默认锁定旋转并延长息屏超时，避免多页采集被息屏或旋转打断。 */
  stabilize?: boolean;
  /** 抓图前重置目标应用，让首屏是真实首屏。 */
  resetState?: ResetStateMode;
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

/** `ui scrollsearch` 只作为长列表入口查找的加速；不可用或格式不认识时不影响布局回退。 */
async function scrollSearch(resolver: ToolchainResolver, snapshot: ToolchainSnapshot, serial: string, root: string,
  signal: AbortSignal, selector: string): Promise<{ id?: string; center?: Bounds } | undefined> {
  const capability = await toolchainCapabilities.probe(resolver, snapshot, 'ui.scrollsearch', signal).catch(() => undefined);
  if (!capability?.available) return undefined;
  const result = await resolver.cli(snapshot, ['ui', 'scrollsearch', selector, '--device', serial, '--timeout', '8000'],
    root, signal, { timeoutMs: 20000 }).catch(() => undefined);
  if (!result || result.status !== 'completed' || result.truncated) return undefined;
  try {
    const start = result.stdout.search(/[[{]/);
    if (start < 0) return undefined;
    const parsed = JSON.parse(result.stdout.slice(start)) as Record<string, unknown>;
    const node = (parsed.result ?? parsed) as Record<string, unknown>;
    return { ...(typeof node.id === 'string' && node.id ? { id: node.id } : {}),
      ...(centerFromBounds(node.bounds) ? { center: centerFromBounds(node.bounds) } : {}) };
  } catch { return undefined; }
}

/** 一键抓图：固定 devecocli 子命令，不暴露任意 shell；截图落在工程受管目录。 */
export async function prepareCaptureTool(root: string, resolver: ToolchainResolver, snapshot: ToolchainSnapshot,
  revision: number, verify: () => Promise<void>, signal: AbortSignal): Promise<RegisteredTool> {
  const descriptor: ToolDescriptor = {
    id: 'device.capture', version: CORE_VERSION,
    description: '在已连接设备或运行中的模拟器上启动应用并抓取首屏/权限弹窗与指定入口截图；支持浅色/深色两套、采集前状态重置与真机录屏；不做上传',
    inputSchema: { type: 'object', additionalProperties: false, properties: {
      device: string(128), display: { type: 'string', pattern: '^[0-9]{1,6}$' },
      product: string(64), module: string(64), ability: string(128),
      launch: { type: 'boolean' },
      labels: { type: 'array', maxItems: 8, items: string(64) },
      record: { type: 'boolean' },
      reinstall: { type: 'boolean' },
      theme: { type: 'string', enum: ['current', 'light', 'dark', 'both'] },
      stabilize: { type: 'boolean' },
      resetState: { type: 'string', enum: ['none', 'stop', 'clear-data'] }
    } },
    outputSchema: {}, effect: 'capture', requiredCapabilities: ['device.list'], timeoutMs: 420000,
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
    const files: { file: string; bytes: number; kind: string; theme?: ThemeMode }[] = [];
    const missing: string[] = [], deviceNotes: string[] = [];
    const themePlan: (ThemeMode | undefined)[] = options.theme === 'both' ? ['light', 'dark'] :
      options.theme === 'light' || options.theme === 'dark' ? [options.theme] : [undefined];
    const guards = await applyCaptureGuards(resolver, snapshot, serial, root, runSignal,
      { stabilize: options.stabilize !== false });
    deviceNotes.push(...guards.notes);
    // Read the theme after wake/unlock: a locked device cannot report it.
    const originalViewmode = themePlan.some(Boolean)
      ? await readViewmode(resolver, snapshot, serial, root, runSignal).catch(() => undefined) : undefined;
    const bundleName = await projectBundleName(root);
    const resetMode = options.resetState ?? 'none';
    if (resetMode !== 'none') {
      const bundle = bundleName;
      if (!bundle) missing.push('未从 AppScope/app.json5 读取到 bundleName；未重置应用状态');
      else {
        const reset = await resetAppState(resolver, snapshot, serial, root, runSignal, bundle, resetMode);
        if (reset.note) deviceNotes.push(reset.note);
        if (!reset.applied) missing.push(reset.note ?? '重置应用状态失败');
      }
    }
    /** Content hash per page and theme, so a theme that never applied is visible. */
    const pageHashes = new Map<string, Partial<Record<ThemeMode, string>>>();
    const shoot = async (name: string, kind: string, theme?: ThemeMode) => {
      // A long multi-page run can outlive the screen-off timer; waking is idempotent.
      await wakeDevice(resolver, snapshot, serial, root, runSignal).catch(() => false);
      const target = path.join(directory, `${theme ? `${theme}-` : ''}${name}.png`);
      const result = await resolver.cli(snapshot, ['ui', 'screenshot', '--device', serial,
        ...(options.display ? ['--display', options.display] : []), '--path', target],
        root, runSignal, { timeoutMs: 60000 });
      if (result.status !== 'completed') throw Error(`DEVICE_SCREENSHOT_FAILED: ${name}`);
      const stat = await fs.stat(target).catch(() => undefined);
      if (!stat || stat.size < 1024) throw Error(`DEVICE_SCREENSHOT_EMPTY: ${name}`);
      files.push({ file: path.relative(root, target).replaceAll('\\', '/'), bytes: stat.size, kind,
        ...(theme ? { theme } : {}) });
      if (theme) {
        const digest = createHash('sha256').update(await fs.readFile(target)).digest('hex');
        const entry = pageHashes.get(kind) ?? {};
        entry[theme] = digest;
        pageHashes.set(kind, entry);
      }
    };
    const launchArgs = (reinstall = false): string[] => ['run', '--skip-build',
      ...(reinstall ? ['--uninstall'] : []), '--device', serial,
      ...(options.product ? ['--product', options.product] : []), ...(options.module ? ['--module', options.module] : []),
      ...(options.ability ? ['--ability', options.ability] : [])];
    /** Whether the project app is the foreground app; unknown stays `true` to avoid a needless relaunch. */
    const appInForeground = async (): Promise<boolean> => {
      if (!bundleName) return true;
      const result = await resolver.cli(snapshot, ['device', 'app', 'foreground', '--device', serial, '--format', 'json'],
        root, runSignal, { timeoutMs: 15000 }).catch(() => undefined);
      if (!result || result.status !== 'completed') return true;
      try {
        const parsed = JSON.parse(result.stdout.slice(result.stdout.search(/[[{]/))) as unknown;
        const names = Array.isArray(parsed) ? parsed.map(item => typeof item === 'string' ? item
          : item && typeof item === 'object' ? String((item as Record<string, unknown>).bundleName ?? '') : '') : [];
        return names.some(name => name === bundleName);
      } catch { return true; }
    };
    /** 返回首屏再点下一个入口；单页应用按返回会退出，退出后重新启动应用。 */
    let relaunchRejected = false;
    const returnToFirstPage = async (firstSignature: string): Promise<void> => {
      for (let attempt = 0; attempt < 2; attempt++) {
        const current = await layoutSignature(resolver, snapshot, serial, root, runSignal).catch(() => undefined);
        if (!current || current === firstSignature) return;
        if (!await pressBack(resolver, snapshot, serial, root, runSignal)) return;
        await settleLayout(resolver, snapshot, serial, root, runSignal);
        if (await appInForeground()) continue;
        const relaunch = await resolver.cli(snapshot, launchArgs(), root, runSignal, { timeoutMs: 180000 });
        const signing = launchSigningIssue(relaunch);
        if (signing) { missing.push(signing); relaunchRejected = true; return; }
        if (relaunch.status !== 'completed') { missing.push('返回后应用已退出，重新启动失败'); return; }
        await settleLayout(resolver, snapshot, serial, root, runSignal, 12000);
        return;
      }
    };
    const labels = options.labels ?? [];
    const captureSeries = async (theme: ThemeMode | undefined): Promise<boolean> => {
      const before = files.length;
      await shoot('01-first-launch', 'permission-or-home', theme);
      const firstSignature = await layoutSignature(resolver, snapshot, serial, root, runSignal).catch(() => undefined);
      for (const [index, label] of labels.entries()) {
        runSignal.throwIfAborted();
        const selector = `base64=${Buffer.from(`text*=${label}`, 'utf8').toString('base64')}`;
        let center: Bounds | undefined, nodeId: string | undefined;
        await waitForSelector(resolver, snapshot, serial, root, runSignal, selector);
        const found = await resolver.cli(snapshot, ['ui', 'find', selector, '--device', serial,
          '--timeout', '8000', '--format', 'json'], root, runSignal, { timeoutMs: 15000 });
        if (found.status === 'completed' && !found.truncated) {
          try {
            const match = JSON.parse(found.stdout) as { id?: unknown; bounds?: unknown };
            if (typeof match.id === 'string' && match.id) nodeId = match.id;
            center = centerFromBounds(match.bounds);
          } catch { /* fall back to layout dump */ }
        }
        if (!center && !nodeId) {
          // 入口在长列表里时先滚动查找；能力不可用或返回不可解析时仍回退布局树。
          const scrolled = await scrollSearch(resolver, snapshot, serial, root, runSignal, selector);
          if (scrolled?.id) nodeId = scrolled.id;
          if (scrolled?.center) center = scrolled.center;
        }
        if (!center && !nodeId) {
          const layout = await resolver.cli(snapshot, ['ui', 'layout', '--device', serial, '--format', 'json'],
            root, runSignal, { timeoutMs: 60000 });
          if (layout.status !== 'completed') { missing.push(`未取得布局，跳过入口“${label}”`); continue; }
          let parsed: unknown;
          try { parsed = JSON.parse(layout.stdout); } catch { missing.push(`布局不是 JSON，跳过入口“${label}”`); continue; }
          center = findNodeCenter(parsed, label);
        }
        if (!center && !nodeId) { missing.push(`未找到“${label}”，跳过`); continue; }
        const click = await resolver.cli(snapshot, nodeId ? ['ui', 'click', '--device', serial,
          '--id', nodeId] : ['ui', 'click', '--device', serial, String(center!.x), String(center!.y)],
          root, runSignal, { timeoutMs: 30000 });
        if (click.status !== 'completed') { missing.push(`点击“${label}”失败`); continue; }
        await settleLayout(resolver, snapshot, serial, root, runSignal);
        await shoot(`${String(index + 2).padStart(2, '0')}-${label.replace(/[^\w\u4e00-\u9fa5-]/g, '_').slice(0, 24)}`,
          label, theme);
        // Always go back to the first page: the next theme's "first screen" must
        // not inherit the last sub-page of the previous series.
        if (firstSignature) await returnToFirstPage(firstSignature);
        if (relaunchRejected) break;
      }
      return files.length > before;
    };
    let recording: string | undefined;
    const startRecording = async (): Promise<void> => {
      if (options.record !== true) return;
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
    const appliedThemes: ThemeMode[] = [];
    try {
      if (options.launch !== false) {
        const launch = await resolver.cli(snapshot, launchArgs(options.reinstall === true), root, runSignal, { timeoutMs: 180000 });
        const signing = launchSigningIssue(launch);
        if (signing) {
          missing.push(signing);
          return { data: { device: { name: device.name, serial: device.serial, kind: device.kind },
            directory: path.relative(root, directory).replaceAll('\\', '/'), files, themes: appliedThemes,
            deviceNotes, toolchainIdentity: snapshot.identity }, status: 'failed' as const, missing };
        }
        const launchText = `${launch.stdout}\n${launch.stderr}`;
        if (/Smoke:\s*FAIL_CRASH/i.test(launchText)) missing.push('应用启动后崩溃；已保留崩溃日志，首屏截图可能不可用');
        else if (/Smoke:\s*FAIL_BLANK/i.test(launchText)) missing.push('应用启动后空白屏；已保留空白截图');
        if (launch.status !== 'completed') missing.push('应用启动未完成；首屏截图可能不是目标应用');
        await settleLayout(resolver, snapshot, serial, root, runSignal, 12000);
      }
      await startRecording();
      let captured = false;
      for (const theme of themePlan) {
        if (theme) {
          const applied = await setViewmode(resolver, snapshot, serial, root, runSignal, theme);
          if (!applied) {
            missing.push(`未能切换为${theme === 'dark' ? '深色' : '浅色'}模式；该主题未采集`);
            continue;
          }
          appliedThemes.push(theme);
          await settleLayout(resolver, snapshot, serial, root, runSignal, 12000);
        }
        if (await captureSeries(theme)) captured = true;
        if (relaunchRejected) break;
      }
      if (!captured) missing.push('没有抓到截图；确认设备前台是目标应用');
      // `device viewmode` can report success without switching anything, so the
      // two series are compared page by page instead of trusting the exit code.
      const pageFiles = new Map<string, { light?: string; dark?: string }>();
      for (const item of files) {
        if (!item.theme) continue;
        const entry = pageFiles.get(item.kind) ?? {};
        entry[item.theme] = path.join(root, item.file);
        pageFiles.set(item.kind, entry);
      }
      for (const [kind, byTheme] of pageHashes) {
        if (!byTheme.light || !byTheme.dark) continue;
        if (byTheme.light === byTheme.dark) {
          missing.push(`“${kind}”浅色与深色截图完全相同；设备或应用可能未切换深色主题`);
          continue;
        }
        const pair = pageFiles.get(kind);
        if (!pair?.light || !pair.dark) continue;
        const [lightLuma, darkLuma] = await Promise.all([meanLuminance(pair.light), meanLuminance(pair.dark)]);
        // A real dark theme drops mean luminance sharply; a clock change does not.
        if (lightLuma !== undefined && darkLuma !== undefined && Math.abs(lightLuma - darkLuma) < 8)
          missing.push(`“${kind}”浅色与深色截图亮度几乎相同（${lightLuma.toFixed(1)} / ${darkLuma.toFixed(1)}）；设备或应用可能未切换深色主题`);
      }
    } finally {
      if (originalViewmode && appliedThemes.length) {
        const restored = await setViewmode(resolver, snapshot, serial, root, runSignal, originalViewmode).catch(() => false);
        if (restored) deviceNotes.push(`已恢复设备主题为 ${originalViewmode}`);
        else missing.push(`设备主题未能恢复为 ${originalViewmode}`);
      } else if (appliedThemes.length) {
        // Some emulators cannot read the dark-mode parameter; restore the common
        // default and say so instead of leaving the device in the last theme.
        const restored = await setViewmode(resolver, snapshot, serial, root, runSignal, 'light').catch(() => false);
        deviceNotes.push(restored ? '未能读取采集前的设备主题；已恢复为浅色'
          : '未能读取采集前的设备主题，也未能恢复；请手动确认设备主题');
      }
      missing.push(...await guards.restore().catch(() => ['设备状态未能恢复']));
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
      directory: path.relative(root, directory).replaceAll('\\', '/'), files, themes: appliedThemes,
      deviceNotes, toolchainIdentity: snapshot.identity },
      status: relaunchRejected ? 'failed' as const : missing.length ? 'incomplete' as const : 'completed' as const, missing };
  } };
}
