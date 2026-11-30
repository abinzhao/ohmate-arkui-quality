import { setTimeout as delay } from 'node:timers/promises';
import { stableHash } from '@quallens/contracts';
import { parseLayoutJson } from '@quallens/core';
import type { ToolchainResolver, ToolchainSnapshot } from '@quallens/toolchain';

const POLL_MS = 350;

export function launchSigningIssue(result: { status: string; stdout: string; stderr: string }): string | undefined {
  if (result.status !== 'failed' ||
    !/(?:\bcode\s*:\s*9568332\b|install sign info inconsistent\b)/i.test(`${result.stdout}\n${result.stderr}`)) return undefined;
  return '覆盖安装被拒（9568332）：应用签名不一致。要保留已安装应用的数据，请使用与现有安装同签名的 HAP。';
}

/** Current layout fingerprint; undefined means the dump could not be read. */
export async function layoutSignature(resolver: ToolchainResolver, snapshot: ToolchainSnapshot, serial: string,
  root: string, signal: AbortSignal): Promise<string | undefined> {
  const result = await resolver.cli(snapshot, ['ui', 'layout', '--device', serial, '--format', 'json'],
    root, signal, { timeoutMs: 60000 });
  if (result.status !== 'completed' || result.truncated) return undefined;
  try { return stableHash(parseLayoutJson(result.stdout)); } catch { return undefined; }
}

/**
 * Wait until two consecutive dumps agree instead of guessing an animation delay.
 * A timeout is not an error: the caller still captures what is on screen.
 */
export async function settleLayout(resolver: ToolchainResolver, snapshot: ToolchainSnapshot, serial: string,
  root: string, signal: AbortSignal, timeoutMs = 8000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let previous: string | undefined;
  let unreadable = 0;
  while (Date.now() < deadline) {
    const next = await layoutSignature(resolver, snapshot, serial, root, signal);
    // A device without a readable layout tree will never settle; stop early
    // instead of polling until the deadline.
    if (!next) {
      unreadable += 1;
      if (unreadable >= 3) return;
    } else unreadable = 0;
    if (next && next === previous) return;
    previous = next;
    await delay(POLL_MS, undefined, { signal });
  }
}

/** Best-effort `ui wait <selector>`; an unsupported CLI must not fail the capture. */
export async function waitForSelector(resolver: ToolchainResolver, snapshot: ToolchainSnapshot, serial: string,
  root: string, signal: AbortSignal, selector: string, timeoutMs = 2500): Promise<boolean> {
  const capability = await resolver.capability(snapshot, 'ui.wait', signal).catch(() => undefined);
  if (!capability?.available) return false;
  const result = await resolver.cli(snapshot, ['ui', 'wait', selector, String(timeoutMs), '--device', serial],
    root, signal, { timeoutMs: timeoutMs + 6000 }).catch(() => undefined);
  return result?.status === 'completed';
}
