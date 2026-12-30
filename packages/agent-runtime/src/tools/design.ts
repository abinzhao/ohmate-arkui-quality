import fs from 'node:fs/promises';
import { CORE_VERSION, stableHash, type ToolDescriptor } from '@quallens/contracts';
import { analyzeLayoutDump, isTrustedDeviceCapture, mergeDesignEvidence, mergeScreenEvidence, parseLayoutJson,
  readDesignEvidence, writeDesignEvidence, type DesignEvidenceEntry, type DesignLayoutAnalysis } from '@quallens/core';
import { parseDeviceList, selectDevice, deviceListArguments, DEVICE_LIST_TIMEOUT_MS, foldArguments, foldStatesFor,
  emulatorForDevice, MAX_FOLD_STATES, type Emulator, type ProcessRunner, type ToolchainResolver,
  type ToolchainSnapshot } from '@quallens/toolchain';
import type { RegisteredTool } from './toolchain.js';
import { launchSigningIssue, layoutSignature, settleLayout, waitForSelector } from './device-wait.js';
import { pressBack, readViewmode, setViewmode, type ThemeMode, type ThemeSelection } from './device-state.js';

export interface DesignVerifyOptions {
  device?: string;
  launch?: boolean;
  density?: number;
  labels?: string[];
  fold?: string[];
  /** 浅色/深色采集：`both` 先浅后深，结束后恢复设备原主题。 */
  theme?: ThemeSelection;
}

const MAX_LABELS = 8;
const MAX_LABEL_LENGTH = 64;
/** System windows that hide the app; only these turn a capture into an explicit gap. */
const BLOCKING_WINDOW = /dialog|toast|permission|inputmethod|keyboard|alert|consent/i;

/** `wm density` is the only local source; without an SDK toolchain it stays unknown. */
async function hdcDensity(runner: ProcessRunner, snapshot: ToolchainSnapshot, serial: string, root: string,
  signal: AbortSignal): Promise<number | undefined> {
  const hdc = snapshot.tools.hdc?.realPath;
  if (!hdc) return undefined;
  try {
    const result = await runner.run({ executable: hdc, args: ['-t', serial, 'shell', 'wm', 'density'],
      cwd: root, timeoutMs: 15000, outputLimit: 8 * 1024 }, signal);
    if (result.status !== 'completed') return undefined;
    const match = /(\d{2,4})/.exec(result.stdout);
    const value = match ? Number(match[1]) : Number.NaN;
    return Number.isFinite(value) && value >= 120 && value <= 1200 ? value : undefined;
  } catch { signal.throwIfAborted(); return undefined; }
}

interface ScreenCapture {
  label: string;
  state?: string;
  theme?: ThemeMode;
  analysis: DesignLayoutAnalysis;
  foreground: string[];
  trusted: boolean;
  /** Content fingerprint, so a click that changed nothing is not counted as a new page. */
  signature: string;
}

/**
 * Device-side design evidence: reads `ui layout` dumps and records only the
 * facts those dumps can prove. It never marks screen-reader, contrast or motion
 * checks as passed, and it refuses to treat a lock screen or launcher as the app.
 */
export async function prepareDesignVerifyTool(root: string, resolver: ToolchainResolver, snapshot: ToolchainSnapshot,
  revision: number, verify: () => Promise<void>, signal: AbortSignal,
  runner?: ProcessRunner): Promise<RegisteredTool> {
  const descriptor: ToolDescriptor = {
    id: 'design.verify', version: CORE_VERSION,
    description: '在已连接设备或模拟器上读取 ui layout，可按页面标注、折叠状态与浅色/深色主题逐页采集设计真机证据；不替代读屏、对比度与动效验收',
    inputSchema: { type: 'object', additionalProperties: false, properties: {
      device: { type: 'string', minLength: 1, maxLength: 128 },
      launch: { type: 'boolean' },
      density: { type: 'integer', minimum: 120, maximum: 1200 },
      labels: { type: 'array', maxItems: MAX_LABELS, items: { type: 'string', minLength: 1, maxLength: MAX_LABEL_LENGTH } },
      fold: { type: 'array', maxItems: MAX_FOLD_STATES, items: { type: 'string', minLength: 1, maxLength: 40 } },
      theme: { type: 'string', enum: ['current', 'light', 'dark', 'both'] }
    } },
    outputSchema: {}, effect: 'capture', requiredCapabilities: ['device.list'], timeoutMs: 420000,
    outputLimit: 256 * 1024, resourceLocks: ['devices']
  };
  const projectRoot = await fs.realpath(root);
  return { descriptor, binding: { projectRoot, targets: [projectRoot],
    executableHash: snapshot.identity, configRevision: revision, verify },
  handler: async (args, runSignal) => {
    await verify();
    const options = args as DesignVerifyOptions;
    const labels = (options.labels ?? []).slice(0, MAX_LABELS);
    const fold = [...new Set((options.fold ?? []).map(item => item.trim()).filter(Boolean))].slice(0, MAX_FOLD_STATES);
    const listed = await resolver.cli(snapshot, deviceListArguments(), root, runSignal, { timeoutMs: DEVICE_LIST_TIMEOUT_MS });
    if (listed.status !== 'completed' || listed.truncated)
      throw Error(`DEVICE_LIST_FAILED: ${listed.status}${listed.exitCode === null ? '' : ` / ${listed.exitCode}`}`);
    const devices = parseDeviceList(listed.stdout);
    if (!devices.length) return { data: { device: null, evidence: null, screens: [] }, status: 'failed' as const,
      missing: ['没有已连接设备或运行中的模拟器；先启动模拟器或连接真机后重试'] };
    const device = selectDevice(devices, options.device, true);
    const serial = device.serial ?? device.name;
    const deviceKey = 'device-' + stableHash([projectRoot, serial]).slice(0, 32);
    const missing: string[] = [];
    const density = options.density ?? (runner ? await hdcDensity(runner, snapshot, serial, root, runSignal) : undefined);
    const settle = (): Promise<void> => settleLayout(resolver, snapshot, serial, root, runSignal);
    if (options.launch !== false) {
      const launch = await resolver.cli(snapshot, ['run', '--skip-build', '--device', serial],
        root, runSignal, { timeoutMs: 180000 });
      const signing = launchSigningIssue(launch);
      if (signing) return { data: { device, evidence: null, screens: [] }, status: 'failed' as const, missing: [signing] };
      if (launch.status !== 'completed') missing.push('应用启动未完成；布局可能不是目标应用');
      else await settle();
    }
    const foreground = async (): Promise<string[]> => {
      const result = await resolver.cli(snapshot,
        ['device', 'app', 'foreground', '--device', serial, '--format', 'json'], root, runSignal, { timeoutMs: 15000 });
      if (result.status !== 'completed') return [];
      try {
        const parsed = parseLayoutJson(result.stdout);
        return Array.isArray(parsed) ? parsed.map(item => typeof item === 'string' ? item
          : typeof item === 'object' && item ? String((item as Record<string, unknown>).bundleName ?? '') : '')
          .filter(Boolean) : [];
      } catch { return []; }
    };
    /** A blocking system window is reported as a gap, never as a design failure. */
    const systemWindow = async (): Promise<string | undefined> => {
      const capability = await resolver.capability(snapshot, 'ui.window', runSignal);
      if (!capability.available) return undefined;
      const result = await resolver.cli(snapshot, ['ui', 'window', 'list', '--device', serial, '--all', '--format', 'json'],
        root, runSignal, { timeoutMs: 20000 });
      if (result.status !== 'completed' || result.truncated) return undefined;
      let parsed: unknown;
      try { parsed = parseLayoutJson(result.stdout); } catch { return undefined; }
      const items = Array.isArray(parsed) ? parsed : [];
      for (const item of items) {
        if (!item || typeof item !== 'object') continue;
        const record = item as Record<string, unknown>;
        const name = [record.name, record.windowName, record.bundleName, record.type]
          .find(value => typeof value === 'string') as string | undefined;
        if (name && BLOCKING_WINDOW.test(name)) return name.slice(0, 120);
      }
      return undefined;
    };
    const capture = async (label: string, state?: string, theme?: ThemeMode): Promise<ScreenCapture | undefined> => {
      const apps = await foreground();
      if (!apps.length) missing.push(`${label}：前台没有应用界面（锁屏或桌面）`);
      const layout = await resolver.cli(snapshot, ['ui', 'layout', '--device', serial, '--format', 'json'],
        root, runSignal, { timeoutMs: 60000 });
      if (layout.status !== 'completed' || layout.truncated) { missing.push(`${label}：未取得 ui layout 输出`); return; }
      let parsed: unknown;
      try { parsed = parseLayoutJson(layout.stdout); }
      catch { missing.push(`${label}：ui layout 输出不是 JSON`); return; }
      const analysis = analyzeLayoutDump(parsed, { ...(density ? { density } : {}), device: deviceKey, deviceType: device.deviceType,
        ...(state ? { state } : {}), ...(theme ? { theme } : {}) });
      for (const gap of analysis.missing) missing.push(`${label}：${gap}`);
      return { label, ...(state ? { state } : {}), ...(theme ? { theme } : {}), analysis, foreground: apps,
        trusted: isTrustedDeviceCapture(analysis, apps), signature: stableHash(parsed) };
    };
    const screens: ScreenCapture[] = [];
    const blocked = await systemWindow();
    if (blocked) missing.push(`系统窗口“${blocked}”正在遮挡应用，未把该屏计入应用页面`);
    // Fold states are captured before label navigation so every state shows the same page.
    const foldStates: string[] = [];
    if (fold.length) {
      const foldCapability = await resolver.capability(snapshot, 'emulator.fold', runSignal);
      let instance: Emulator | undefined;
      if (device.kind === 'emulator') {
        const list = await resolver.cli(snapshot, ['emulator', 'list', '--format', 'json'], root, runSignal, { timeoutMs: 30000 });
        if (list.status === 'completed') {
          try {
            const parsed = JSON.parse(list.stdout.replace(/^[^\[]*/, '').replace(/[^\]]*$/, '') || '[]') as Emulator[];
            if (Array.isArray(parsed)) instance = emulatorForDevice(parsed, device);
          } catch { /* 折叠状态依赖实例元数据；读不到时不猜测设备类型。 */ }
        }
      }
      const allowed = foldStatesFor(instance?.deviceType);
      if (!foldCapability.available) missing.push('当前 DevEco CLI 不支持 emulator fold；折叠状态未采集');
      else if (device.kind !== 'emulator') missing.push('折叠状态只支持模拟器；真机未采集');
      else if (!allowed.length) missing.push(`未识别到可折叠设备类型（${instance?.deviceType ?? '未知'}）；折叠状态未采集`);
      else {
        const rejected = fold.filter(state => !allowed.includes(state));
        if (rejected.length) missing.push(`该设备不支持折叠状态：${rejected.join('、')}`);
        for (const state of fold.filter(item => allowed.includes(item))) {
          runSignal.throwIfAborted();
          const applied = await resolver.cli(snapshot, foldArguments(instance?.name ?? serial, state, allowed),
            root, runSignal, { timeoutMs: 60000 });
          if (applied.status !== 'completed') { missing.push(`切换到 ${state} 失败`); continue; }
          await settle();
          const screen = await capture(`${state}/首屏`, state);
          if (!screen) continue;
          foldStates.push(state);
          screens.push(screen);
        }
        // Restore the expanded state so label navigation runs on the default layout.
        if (foldStates.length) {
          await resolver.cli(snapshot, foldArguments(instance?.name ?? serial, allowed[0]!, allowed),
            root, runSignal, { timeoutMs: 60000 }).catch(() => undefined);
          await settle();
        }
      }
    }
    /** 点下一个入口前回到首屏；单页应用按返回会退出，退出后重新启动应用。 */
    let relaunchRejected = false;
    const returnToFirstPage = async (firstSignature: string): Promise<void> => {
      for (let attempt = 0; attempt < 2; attempt++) {
        const current = await layoutSignature(resolver, snapshot, serial, root, runSignal).catch(() => undefined);
        if (!current || current === firstSignature) return;
        if (!await pressBack(resolver, snapshot, serial, root, runSignal)) return;
        await settle();
        if ((await foreground()).length) continue;
        const relaunch = await resolver.cli(snapshot, ['run', '--skip-build', '--device', serial], root, runSignal,
          { timeoutMs: 180000 });
        const signing = launchSigningIssue(relaunch);
        if (signing) { missing.push(signing); relaunchRejected = true; return; }
        if (relaunch.status !== 'completed') { missing.push('返回后应用已退出，重新启动失败'); return; }
        await settle();
        return;
      }
    };
    const themePlan: (ThemeMode | undefined)[] = options.theme === 'both' ? ['light', 'dark'] :
      options.theme === 'light' || options.theme === 'dark' ? [options.theme] : [undefined];
    const originalViewmode = themePlan.some(Boolean)
      ? await readViewmode(resolver, snapshot, serial, root, runSignal).catch(() => undefined) : undefined;
    const appliedThemes: ThemeMode[] = [];
    const deviceNotes: string[] = [];
    try {
      for (const theme of themePlan) {
        if (theme) {
          const applied = await setViewmode(resolver, snapshot, serial, root, runSignal, theme);
          if (!applied) {
            missing.push(`未能切换为${theme === 'dark' ? '深色' : '浅色'}模式；该主题未采集`);
            continue;
          }
          appliedThemes.push(theme);
          await settle();
        }
        const tag = (label: string): string => theme ? `${theme}/${label}` : label;
        // 主题之间布局 dump 可能完全相同，去重必须按主题各自计算。
        const seen = new Map<string, string>();
        const first = await capture(tag('首屏'), undefined, theme);
        let firstSignature: string | undefined;
        if (first) {
          const duplicate = seen.get(first.signature);
          if (duplicate) missing.push(`首屏与“${duplicate}”界面相同，未重复计入`);
          else { seen.set(first.signature, first.label); screens.push(first); firstSignature = first.signature; }
        }
        for (const [index, label] of labels.entries()) {
          runSignal.throwIfAborted();
          const selector = `base64=${Buffer.from(`text*=${label}`, 'utf8').toString('base64')}`;
          // Wait for a late-rendered entry before failing the label.
          await waitForSelector(resolver, snapshot, serial, root, runSignal, selector);
          const found = await resolver.cli(snapshot, ['ui', 'find', selector, '--device', serial, '--timeout', '8000', '--format', 'json'],
            root, runSignal, { timeoutMs: 15000 });
          let nodeId: string | undefined, center: { x: number; y: number } | undefined;
          if (found.status === 'completed' && !found.truncated) {
            try {
              const match = parseLayoutJson(found.stdout) as { id?: unknown; bounds?: unknown };
              if (typeof match?.id === 'string' && match.id) nodeId = match.id;
              if (Array.isArray(match?.bounds) && match.bounds.length >= 4) {
                const values = match.bounds.slice(0, 4).map(Number);
                if (values.every(Number.isFinite))
                  center = { x: Math.round((values[0]! + values[2]!) / 2), y: Math.round((values[1]! + values[3]!) / 2) };
              }
            } catch { /* 回退到布局节点查找。 */ }
          }
          if (!nodeId && !center) { missing.push(`未找到“${label}”，跳过`); continue; }
          const click = await resolver.cli(snapshot, nodeId
            ? ['ui', 'click', '--device', serial, '--id', nodeId]
            : ['ui', 'click', '--device', serial, String(center!.x), String(center!.y)],
            root, runSignal, { timeoutMs: 30000 });
          if (click.status !== 'completed') { missing.push(`点击“${label}”失败`); continue; }
          await settle();
          const screen = await capture(tag(label), undefined, theme);
          if (!screen) continue;
          const duplicate = seen.get(screen.signature);
          if (duplicate) { missing.push(`“${label}”与“${duplicate}”界面相同，未作为独立页面计入`); continue; }
          seen.set(screen.signature, screen.label);
          screens.push(screen);
          // Always go back to the first page: the next theme's "first screen" must
          // not inherit the last sub-page of the previous series.
          if (firstSignature) await returnToFirstPage(firstSignature);
          if (relaunchRejected) break;
        }
        if (relaunchRejected) break;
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
        // Without a readable view mode the switch itself is unverified: layout
        // dumps carry no colors, so `theme` records what was requested.
        missing.push('设备不报告当前主题；深浅切换未经验证，theme 仅表示请求值');
      }
    }
    // 只有所有页面都确认是应用界面时才写入证据；锁屏、桌面和系统页不能当应用验收。
    const trusted = !relaunchRejected && screens.length > 0 && screens.every(screen => screen.trusted);
    // Aggregate navigation labels within one fold state and theme, never across observation conditions.
    const conditions = new Map<string, ScreenCapture[]>();
    if (trusted) for (const screen of screens) {
      const key = JSON.stringify([screen.state, screen.theme]);
      const group = conditions.get(key) ?? [];
      group.push(screen);
      conditions.set(key, group);
    }
    const aggregated: DesignEvidenceEntry[] = [...conditions.values()].flatMap(group =>
      mergeScreenEvidence(group.map(screen => ({ label: screen.label, evidence: screen.analysis.evidence }))));
    let file: string | null = null;
    if (aggregated.length) {
      const previous = await readDesignEvidence(root);
      file = await writeDesignEvidence(root, mergeDesignEvidence(previous, aggregated));
    }
    return { data: { device: { name: device.name, serial: device.serial, kind: device.kind },
      evidence: file, trusted, density: density ?? null, entries: aggregated, fold: foldStates, themes: appliedThemes,
      deviceNotes,
      screens: screens.map(screen => ({ label: screen.label, ...(screen.state ? { state: screen.state } : {}),
        ...(screen.theme ? { theme: screen.theme } : {}),
        trusted: screen.trusted, foreground: screen.foreground, nodes: screen.analysis.nodes,
        clickable: screen.analysis.clickable, labeled: screen.analysis.labeled, locked: screen.analysis.locked,
        insets: screen.analysis.insets, issues: screen.analysis.issues.length })) },
      status: relaunchRejected ? 'failed' as const : missing.length ? 'incomplete' as const : 'completed' as const, missing };
  } };
}
