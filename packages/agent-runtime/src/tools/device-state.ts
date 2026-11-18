import type { ToolchainResolver, ToolchainSnapshot } from '@quallens/toolchain';

/** View modes the official CLI can set; the current mode is only what the device reports. */
export type ThemeMode = 'light' | 'dark';
/** Which themes a device capture should produce; `both` means light first, then dark. */
export type ThemeSelection = 'current' | ThemeMode | 'both';
/** How far `device capture` may reset the target app before capturing. */
export type ResetStateMode = 'none' | 'stop' | 'clear-data';

const DEFAULT_SLEEP_MS = 30_000;
const CAPTURE_SLEEP_MS = 600_000;

type Run = (args: string[], timeoutMs?: number) => Promise<{ status: string; stdout: string }>;

function runner(resolver: ToolchainResolver, snapshot: ToolchainSnapshot, serial: string, root: string,
  signal: AbortSignal): Run {
  return async (args, timeoutMs = 20000) => {
    const result = await resolver.cli(snapshot, args, root, signal, { timeoutMs });
    return { status: result.status, stdout: result.stdout };
  };
}

async function supported(resolver: ToolchainResolver, snapshot: ToolchainSnapshot,
  name: Parameters<ToolchainResolver['capability']>[1], signal: AbortSignal): Promise<boolean> {
  const capability = await resolver.capability(snapshot, name, signal).catch(() => undefined);
  return capability?.available === true;
}

/** Current view mode, or undefined when the CLI or the device cannot report it. */
export async function readViewmode(resolver: ToolchainResolver, snapshot: ToolchainSnapshot, serial: string,
  root: string, signal: AbortSignal): Promise<ThemeMode | undefined> {
  if (!await supported(resolver, snapshot, 'device.viewmode', signal)) return undefined;
  const result = await runner(resolver, snapshot, serial, root, signal)(['device', 'viewmode', '--device', serial]);
  if (result.status !== 'completed') return undefined;
  const text = result.stdout.toLowerCase();
  if (/\bdark\b/.test(text)) return 'dark';
  if (/\blight\b/.test(text)) return 'light';
  return undefined;
}

export async function setViewmode(resolver: ToolchainResolver, snapshot: ToolchainSnapshot, serial: string,
  root: string, signal: AbortSignal, mode: ThemeMode): Promise<boolean> {
  if (!await supported(resolver, snapshot, 'device.viewmode', signal)) return false;
  const result = await runner(resolver, snapshot, serial, root, signal)(['device', 'viewmode', mode, '--device', serial]);
  return result.status === 'completed';
}

export async function wakeDevice(resolver: ToolchainResolver, snapshot: ToolchainSnapshot, serial: string,
  root: string, signal: AbortSignal): Promise<boolean> {
  if (!await supported(resolver, snapshot, 'device.wake', signal)) return false;
  const result = await runner(resolver, snapshot, serial, root, signal)(['device', 'wake', '--device', serial]);
  return result.status === 'completed';
}

export async function unlockDevice(resolver: ToolchainResolver, snapshot: ToolchainSnapshot, serial: string,
  root: string, signal: AbortSignal): Promise<boolean> {
  if (!await supported(resolver, snapshot, 'device.unlock', signal)) return false;
  const result = await runner(resolver, snapshot, serial, root, signal)(['device', 'unlock', '--device', serial]);
  return result.status === 'completed';
}

/** Press the system back key; returns false when the CLI cannot send key events. */
export async function pressBack(resolver: ToolchainResolver, snapshot: ToolchainSnapshot, serial: string,
  root: string, signal: AbortSignal): Promise<boolean> {
  if (!await supported(resolver, snapshot, 'ui.presskey', signal)) return false;
  const result = await runner(resolver, snapshot, serial, root, signal)(['ui', 'press_key', 'back', '--device', serial]);
  return result.status === 'completed';
}

export interface CaptureGuards {
  /** Human-readable record of every device change that survives this run. */
  notes: string[];
  /** Restores what can be restored; unresolved items stay in the returned notes. */
  restore: () => Promise<string[]>;
}

/**
 * Put the device into a state where a multi-page capture can finish.
 *
 * Wake/unlock are idempotent and leave nothing behind. Rotation lock and the
 * screen-off timeout have no readable getter in the official CLI, so they are
 * only changed when `stabilize` is set and the original values are reported as
 * unrecoverable instead of being guessed silently.
 */
export async function applyCaptureGuards(resolver: ToolchainResolver, snapshot: ToolchainSnapshot, serial: string,
  root: string, signal: AbortSignal, options: { stabilize: boolean }): Promise<CaptureGuards> {
  const notes: string[] = [];
  const run = runner(resolver, snapshot, serial, root, signal);
  if (await wakeDevice(resolver, snapshot, serial, root, signal)) notes.push('已唤醒设备屏幕');
  if (await unlockDevice(resolver, snapshot, serial, root, signal)) notes.push('已尝试解锁设备屏幕');
  let rotationLocked = false, sleepChanged = false;
  if (options.stabilize) {
    if (await supported(resolver, snapshot, 'device.screen.rotationlock', signal)) {
      const locked = await run(['device', 'screen', 'rotation-lock', 'on', '--device', serial]);
      rotationLocked = locked.status === 'completed';
      if (rotationLocked) notes.push('已锁定屏幕旋转；结束后恢复为自动旋转（原状态不可读）');
    }
    if (await supported(resolver, snapshot, 'device.screen.sleeptime', signal)) {
      const changed = await run(['device', 'screen', 'sleeptime', String(CAPTURE_SLEEP_MS), '--device', serial]);
      sleepChanged = changed.status === 'completed';
      if (sleepChanged) notes.push(`已把息屏超时改为 ${CAPTURE_SLEEP_MS}ms；结束后恢复为 ${DEFAULT_SLEEP_MS}ms（原值不可读）`);
    }
  }
  return {
    notes,
    restore: async () => {
      const pending: string[] = [];
      if (rotationLocked) {
        const restored = await run(['device', 'screen', 'rotation-lock', 'off', '--device', serial]).catch(() => ({ status: 'failed' }));
        if (restored.status !== 'completed') pending.push('屏幕旋转锁定未能恢复为自动旋转');
      }
      if (sleepChanged) {
        const restored = await run(['device', 'screen', 'sleeptime', String(DEFAULT_SLEEP_MS), '--device', serial])
          .catch(() => ({ status: 'failed' }));
        if (restored.status !== 'completed') pending.push('息屏超时未能恢复为 30000ms');
      }
      return pending;
    },
  };
}

/**
 * Reset the target app before a capture so the first screen is the real first
 * screen. `clear-data` also removes granted permissions, so the caller must
 * expect the system privacy dialogs to come back.
 */
export async function resetAppState(resolver: ToolchainResolver, snapshot: ToolchainSnapshot, serial: string,
  root: string, signal: AbortSignal, bundle: string, mode: Exclude<ResetStateMode, 'none'>):
  Promise<{ applied: boolean; note?: string }> {
  const capability = mode === 'clear-data' ? 'device.app.cleardata' : 'device.app.stop';
  if (!await supported(resolver, snapshot, capability, signal))
    return { applied: false, note: `当前 DevEco CLI 不支持 device app ${mode === 'clear-data' ? 'cleardata' : 'stop'}；未重置应用状态` };
  const args = ['device', 'app', mode === 'clear-data' ? 'cleardata' : 'stop', '--bundle', bundle, '--device', serial];
  const result = await runner(resolver, snapshot, serial, root, signal)(args, 60000);
  return result.status === 'completed'
    ? { applied: true, note: mode === 'clear-data' ? '已清除应用数据，系统隐私弹窗会重新出现' : '已停止应用' }
    : { applied: false, note: `重置应用状态失败（${mode}）` };
}
