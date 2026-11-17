import fs from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { CORE_VERSION, stableHash, type ToolDescriptor } from '@quallens/contracts';
import { analyzeLayoutDump, isTrustedDeviceCapture, mergeDesignEvidence, mergeScreenEvidence, parseLayoutJson,
  readDesignEvidence, writeDesignEvidence, type DesignEvidenceEntry, type DesignLayoutAnalysis } from '@quallens/core';
import { parseDeviceList, selectDevice, deviceListArguments, DEVICE_LIST_TIMEOUT_MS,
  type ProcessRunner, type ToolchainResolver, type ToolchainSnapshot } from '@quallens/toolchain';
import type { RegisteredTool } from './toolchain.js';

export interface DesignVerifyOptions {
  device?: string;
  launch?: boolean;
  density?: number;
  labels?: string[];
}

const MAX_LABELS = 8;
const MAX_LABEL_LENGTH = 64;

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
    description: '在已连接设备或模拟器上读取 ui layout，可按页面标注逐页采集设计真机证据；不替代读屏、对比度与动效验收',
    inputSchema: { type: 'object', additionalProperties: false, properties: {
      device: { type: 'string', minLength: 1, maxLength: 128 },
      launch: { type: 'boolean' },
      density: { type: 'integer', minimum: 120, maximum: 1200 },
      labels: { type: 'array', maxItems: MAX_LABELS, items: { type: 'string', minLength: 1, maxLength: MAX_LABEL_LENGTH } }
    } },
    outputSchema: {}, effect: 'capture', requiredCapabilities: ['device.list'], timeoutMs: 300000,
    outputLimit: 256 * 1024, resourceLocks: ['devices']
  };
  const projectRoot = await fs.realpath(root);
  return { descriptor, binding: { projectRoot, targets: [projectRoot],
    executableHash: snapshot.identity, configRevision: revision, verify },
  handler: async (args, runSignal) => {
    await verify();
    const options = args as DesignVerifyOptions;
    const labels = (options.labels ?? []).slice(0, MAX_LABELS);
    const listed = await resolver.cli(snapshot, deviceListArguments(), root, runSignal, { timeoutMs: DEVICE_LIST_TIMEOUT_MS });
    if (listed.status !== 'completed' || listed.truncated)
      throw Error(`DEVICE_LIST_FAILED: ${listed.status}${listed.exitCode === null ? '' : ` / ${listed.exitCode}`}`);
    const devices = parseDeviceList(listed.stdout);
    if (!devices.length) return { data: { device: null, evidence: null, screens: [] }, status: 'failed' as const,
      missing: ['没有已连接设备或运行中的模拟器；先启动模拟器或连接真机后重试'] };
    const device = selectDevice(devices, options.device, true);
    const serial = device.serial ?? device.name;
    const missing: string[] = [];
    const density = options.density ?? (runner ? await hdcDensity(runner, snapshot, serial, root, runSignal) : undefined);
    if (options.launch !== false) {
      const launch = await resolver.cli(snapshot, ['run', '--skip-build', '--device', serial],
        root, runSignal, { timeoutMs: 180000 });
      if (launch.status !== 'completed') missing.push('应用启动未完成；布局可能不是目标应用');
      else await delay(2000, undefined, { signal: runSignal });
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
    const capture = async (label: string): Promise<ScreenCapture | undefined> => {
      const apps = await foreground();
      if (!apps.length) missing.push(`${label}：前台没有应用界面（锁屏或桌面）`);
      const layout = await resolver.cli(snapshot, ['ui', 'layout', '--device', serial, '--format', 'json'],
        root, runSignal, { timeoutMs: 60000 });
      if (layout.status !== 'completed' || layout.truncated) { missing.push(`${label}：未取得 ui layout 输出`); return; }
      let parsed: unknown;
      try { parsed = parseLayoutJson(layout.stdout); }
      catch { missing.push(`${label}：ui layout 输出不是 JSON`); return; }
      const analysis = analyzeLayoutDump(parsed, { ...(density ? { density } : {}), device: serial });
      for (const gap of analysis.missing) missing.push(`${label}：${gap}`);
      return { label, analysis, foreground: apps, trusted: isTrustedDeviceCapture(analysis, apps),
        signature: stableHash(parsed) };
    };
    const screens: ScreenCapture[] = [];
    const seen = new Map<string, string>();
    const first = await capture('首屏');
    if (first) { screens.push(first); seen.set(first.signature, first.label); }
    for (const label of labels) {
      runSignal.throwIfAborted();
      const selector = `base64=${Buffer.from(`text*=${label}`, 'utf8').toString('base64')}`;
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
      await delay(1500, undefined, { signal: runSignal });
      const screen = await capture(label);
      if (!screen) continue;
      const duplicate = seen.get(screen.signature);
      if (duplicate) { missing.push(`“${label}”与“${duplicate}”界面相同，未作为独立页面计入`); continue; }
      seen.set(screen.signature, screen.label);
      screens.push(screen);
    }
    // 只有所有页面都确认是应用界面时才写入证据；锁屏、桌面和系统页不能当应用验收。
    const trusted = screens.length > 0 && screens.every(screen => screen.trusted);
    const previous = await readDesignEvidence(root);
    const aggregated: DesignEvidenceEntry[] = trusted
      ? mergeScreenEvidence(screens.map(screen => ({ label: screen.label, evidence: screen.analysis.evidence }))) : [];
    const entries = trusted ? mergeDesignEvidence(previous, aggregated) : previous;
    const file = await writeDesignEvidence(root, entries);
    return { data: { device: { name: device.name, serial: device.serial, kind: device.kind },
      evidence: file, trusted, density: density ?? null, entries: aggregated,
      screens: screens.map(screen => ({ label: screen.label, trusted: screen.trusted, foreground: screen.foreground,
        nodes: screen.analysis.nodes, clickable: screen.analysis.clickable, labeled: screen.analysis.labeled,
        locked: screen.analysis.locked, insets: screen.analysis.insets, issues: screen.analysis.issues.length })) },
      status: missing.length ? 'incomplete' as const : 'completed' as const, missing };
  } };
}
