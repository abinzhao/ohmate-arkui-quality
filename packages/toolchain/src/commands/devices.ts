export interface Device { name: string; serial: string; kind: 'device' | 'emulator'; deviceType?: string }
/**
 * `device list` 首次调用要拉起 hdc 守护进程并等模拟器握手；默认 15s 会把成功的列举误判成失败。
 * 三处 Agent 工具统一使用同一命令与预算，避免一处放宽、一处仍间歇失败。
 */
export const DEVICE_LIST_TIMEOUT_MS = 60000;
export const deviceListArguments = (): string[] => ['device', 'list', '--format', 'json'];
export function parseDeviceList(text: string): Device[] {
  try {
    const value = JSON.parse(text) as Device[];
    if (!Array.isArray(value) || value.length > 64 || value.some(d => !d || typeof d.name !== 'string' ||
      !d.name || d.name.length > 200 || typeof d.serial !== 'string' || !/^[\w.:-]{1,128}$/.test(d.serial) ||
      !['device', 'emulator'].includes(d.kind))) throw Error();
    return value.map(d => ({ name: d.name, serial: d.serial, kind: d.kind, deviceType: d.deviceType }));
  } catch { throw Error('DEVICE_FORMAT'); }
}
export function selectDevice(devices: Device[], selected?: string, allowPhysical = false): Device {
  const matches = selected ? devices.filter(d => d.serial === selected || d.name === selected) : devices;
  if (!matches.length) throw Error('NO_DEVICE');
  if (matches.length !== 1) throw Error('DEVICE_SELECTION_REQUIRED');
  if (matches[0].kind !== 'emulator' && !allowPhysical) throw Error('PHYSICAL_DEVICE_APPROVAL_REQUIRED');
  return matches[0];
}

export interface Emulator {
  name: string; status: 'running' | 'stopped'; serial: string | null; deviceType?: string; osVersion?: string;
}
export function parseEmulatorList(text: string): Emulator[] {
  try {
    const value = JSON.parse(text) as Emulator[];
    if (!Array.isArray(value) || value.length > 64 || value.some(d => !d || typeof d.name !== 'string' ||
      !/^[^\s\-\u0000-\u001f][^\u0000-\u001f]{0,199}$/.test(d.name) || !['running', 'stopped'].includes(d.status) ||
      (d.serial !== null && (typeof d.serial !== 'string' || !/^[\w.][\w.:-]{0,127}$/.test(d.serial))))) throw Error();
    if (new Set(value.map(d => d.name)).size !== value.length) throw Error();
    return value.map(d => ({ name: d.name, status: d.status, serial: d.serial,
      deviceType: d.deviceType, osVersion: d.osVersion }));
  } catch { throw Error('EMULATOR_FORMAT'); }
}
export function emulatorArguments(instances: Emulator[], action: 'start' | 'stop', name: string): string[] {
  const matches = instances.filter(d => d.name === name);
  if (matches.length !== 1 || !['start', 'stop'].includes(action)) throw Error('EMULATOR_SELECTION');
  if (matches[0].status !== (action === 'start' ? 'stopped' : 'running')) throw Error('EMULATOR_STATE');
  // No reset/download/license flags. Names are selected from the verified existing-instance catalog.
  return ['emulator', action, matches[0].name];
}

/**
 * Fold states accepted by `devecocli emulator fold`, keyed by the device type the
 * emulator reports. Anything else has no fold surface and must not be offered.
 */
export const FOLD_STATES: Record<string, string[]> = {
  foldable: ['open', 'half-open', 'close'],
  '2in1_foldable': ['open', 'vertical-open', 'half-open', 'close'],
  '2in1 foldable': ['open', 'vertical-open', 'half-open', 'close'],
  triplefold: ['single', 'double', 'triple', 'left-folded-right-half-folded', 'left-half-folded-right-expanded',
    'left-expanded-right-folded', 'left-half-folded-right-folded', 'left-expanded-right-half-folded',
    'left-half-folded-right-half-folded']
};
export const MAX_FOLD_STATES = 6;

/** Device types that expose a fold control; physical devices never do. */
export function foldStatesFor(deviceType: string | undefined): string[] {
  if (!deviceType) return [];
  return FOLD_STATES[deviceType.trim().toLowerCase()] ?? [];
}

/** Resolve the emulator instance behind a selected device so fold state can be applied. */
export function emulatorForDevice(instances: Emulator[], device: Device): Emulator | undefined {
  const serial = device.serial;
  return instances.find(item => serial ? item.serial === serial : item.name === device.name) ??
    instances.find(item => item.name === device.name);
}

export function foldArguments(target: string, state: string, allowed: string[]): string[] {
  if (!target || target.length > 128 || /[\u0000-\u001f]/.test(target)) throw Error('EMULATOR_SELECTION');
  if (!allowed.includes(state)) throw Error('EMULATOR_FOLD_STATE');
  return ['emulator', 'fold', state, '--target', target];
}

export interface LogOptions {
  device: string; bundleName: string; level?: 'D' | 'I' | 'W' | 'E' | 'F';
  fromSeconds?: number; toSeconds?: number; tail?: number; followSeconds?: number;
}
export function logArguments(options: LogOptions): string[] {
  const { device, bundleName, level = 'E', fromSeconds = 300, toSeconds = 0, tail = 200, followSeconds = 0 } = options;
  if (Object.keys(options).some(k => !['device', 'bundleName', 'level', 'fromSeconds', 'toSeconds', 'tail', 'followSeconds'].includes(k)) ||
    typeof device !== 'string' || !/^[\w.][\w.:-]{0,127}$/.test(device) ||
    typeof bundleName !== 'string' || !/^[A-Za-z][\w]*(?:\.[A-Za-z][\w]*){1,15}$/.test(bundleName) ||
    bundleName.length > 200 || !['D', 'I', 'W', 'E', 'F'].includes(level) ||
    !Number.isInteger(fromSeconds) || fromSeconds < 1 || fromSeconds > 86400 ||
    !Number.isInteger(toSeconds) || toSeconds < 0 || toSeconds >= fromSeconds ||
    !Number.isInteger(tail) || tail < 1 || tail > 2000 ||
    !Number.isInteger(followSeconds) || followSeconds < 0 || followSeconds > 300 ||
    (followSeconds > 0 && toSeconds !== 0)) throw Error('LOG_OPTIONS');
  return ['log', '--device', device, '--bundle-name', bundleName, '--level', level, '--tail', String(tail),
    '--from', `${fromSeconds}s`, ...(followSeconds ? ['--follow'] : toSeconds ? ['--to', `${toSeconds}s`] : [])];
}
