import { redact } from './EventStore';

export interface EnvironmentValue { key: string; value: string }
export class EnvironmentSnapshot {
  entries: EnvironmentValue[] = [];
  missing: string[] = [];
}
export function validateEnvironmentAllowlist(names: string[]): void {
  if (names.length > 16 || new Set(names).size !== names.length || names.some((name: string) =>
    !/^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(name) ||
    /token|secret|pass|credential|private|key|cert|cookie|session|auth|path|home|dir|pwd|cwd|temp/i.test(name))) {
    throw new Error('ENVIRONMENT_ALLOWLIST');
  }
}
/** Read only explicitly registered non-sensitive names; never enumerate the process environment. */
export function collectRuntimeEnvironment(names: string[],
  read: (name: string) => string | undefined): EnvironmentSnapshot {
  validateEnvironmentAllowlist(names);
  const snapshot = new EnvironmentSnapshot();
  names.forEach((name: string) => {
    try {
      const value = read(name);
      if (typeof value !== 'string') { snapshot.missing.push(name + ': 系统未提供该值'); return; }
      if (value.length > 1024 || /[\\/]|[\x00-\x1f\x7f]/.test(value)) {
        snapshot.missing.push(name + ': 值包含路径、控制字符或超过1024字符'); return;
      }
      snapshot.entries.push({ key: name, value: redact(value) });
    } catch (_) { snapshot.missing.push(name + ': 系统读取失败'); }
  });
  return snapshot;
}
