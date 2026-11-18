/**
 * Device environment controls: weak-network simulation, mocked location and
 * emulator provisioning. Every command is built here so no caller can inject
 * extra shell arguments.
 */
const DEVICE = /^[\w.:-]{1,128}$/;
const EMULATOR_NAME = /^[^\s\-][^\u0000-\u001f]{0,199}$/;

function deviceArgs(device: string): string[] {
  if (!DEVICE.test(device)) throw Error('DEVICE_SELECTION');
  return ['--device', device];
}

export function networkSimArguments(options: { action: 'start' | 'stop' | 'list'; device: string; id?: number }):
string[] {
  const args = ['device', 'network-sim', options.action, ...deviceArgs(options.device)];
  if (options.action === 'start') {
    if (!Number.isInteger(options.id) || (options.id as number) < 1 || (options.id as number) > 9999)
      throw Error('NETWORK_SCENARIO');
    args.push('--id', String(options.id));
  }
  return args;
}

export function locationArguments(options: { action: 'set' | 'clear'; device: string;
  latitude?: number; longitude?: number }): string[] {
  if (options.action === 'clear') return ['device', 'location', 'disable', ...deviceArgs(options.device)];
  const { latitude, longitude } = options;
  if (typeof latitude !== 'number' || !Number.isFinite(latitude) || latitude < -90 || latitude > 90)
    throw Error('LOCATION_LATITUDE');
  if (typeof longitude !== 'number' || !Number.isFinite(longitude) || longitude < -180 || longitude > 180)
    throw Error('LOCATION_LONGITUDE');
  return ['device', 'location', 'set', '--latitude', String(latitude), '--longitude', String(longitude),
    ...deviceArgs(options.device)];
}

export function emulatorCreateArguments(options: { name: string; imageRoot: string; screenProfile?: string;
  storage?: number; memory?: number; force?: boolean }): string[] {
  if (!EMULATOR_NAME.test(options.name)) throw Error('EMULATOR_NAME');
  const root = options.imageRoot.trim();
  if (!root || root.length > 1024 || /[\u0000-\u001f]/.test(root)) throw Error('EMULATOR_IMAGE_ROOT');
  const args = ['emulator', 'create', options.name, '--image-root', root];
  if (options.screenProfile !== undefined) {
    if (!/^[\w.-]{1,64}$/.test(options.screenProfile)) throw Error('EMULATOR_SCREEN_PROFILE');
    args.push('--screen-profile', options.screenProfile);
  }
  if (options.storage !== undefined) {
    if (!Number.isInteger(options.storage) || options.storage < 2 || options.storage > 1023) throw Error('EMULATOR_STORAGE');
    args.push('--storage', String(options.storage));
  }
  if (options.memory !== undefined) {
    if (!Number.isInteger(options.memory) || options.memory < 2 || options.memory > 32) throw Error('EMULATOR_MEMORY');
    args.push('--memory', String(options.memory));
  }
  if (options.force === true) args.push('--force');
  return args;
}
