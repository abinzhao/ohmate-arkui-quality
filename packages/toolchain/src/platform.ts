import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export type HostPlatform = NodeJS.Platform;

/** Windows environment names are case-insensitive; never assume the caller's casing. */
export function envValue(source: NodeJS.ProcessEnv, key: string, platform: HostPlatform = process.platform): string | undefined {
  if (platform !== 'win32') return source[key];
  const actual = Object.keys(source).find(name => name.toLowerCase() === key.toLowerCase());
  return actual ? source[actual] : undefined;
}

export function executableSuffix(platform: HostPlatform = process.platform): string {
  return platform === 'win32' ? '.exe' : '';
}

/** Resolve a command through PATHEXT without invoking a shell. */
export function executableNames(name: string, platform: HostPlatform = process.platform,
                                env: NodeJS.ProcessEnv = process.env): string[] {
  if (platform !== 'win32') return [name];
  if (/\.(?:exe|cmd|bat|com)$/i.test(name)) return [name];
  const extensions = (envValue(env, 'PATHEXT', platform) ?? '.COM;.EXE;.BAT;.CMD')
    .split(';').map(value => value.trim().toLowerCase()).filter(Boolean);
  return [name, ...extensions.map(extension => name + extension)];
}

export function pathEntries(env: NodeJS.ProcessEnv = process.env, platform: HostPlatform = process.platform): string[] {
  return (envValue(env, 'PATH', platform) ?? '').split(path.delimiter).filter(Boolean);
}

/** Default DevEco Studio locations, including the Windows install roots used by DevEco 5/6. */
export function defaultStudioHomes(env: NodeJS.ProcessEnv = process.env, platform: HostPlatform = process.platform,
                                   home = os.homedir()): string[] {
  const values: string[] = [];
  if (platform === 'darwin') {
    values.push('/Applications/DevEco-Studio.app', path.join(home, 'Applications/DevEco-Studio.app'));
  } else if (platform === 'win32') {
    const local = envValue(env, 'LOCALAPPDATA', platform) ?? path.join(home, 'AppData', 'Local');
    for (const root of [envValue(env, 'ProgramFiles', platform), envValue(env, 'ProgramFiles(x86)', platform)])
      if (root) for (const name of ['DevEco Studio', 'DevEcoStudio', 'Huawei\\DevEco Studio', 'Huawei\\DevEcoStudio'])
        values.push(path.join(root, name));
    for (const name of ['Huawei\\DevEco Studio', 'Huawei\\DevEcoStudio', 'Programs\\DevEco Studio'])
      values.push(path.join(local, name));
  } else {
    values.push('/opt/deveco-studio', '/usr/local/deveco-studio', path.join(home, 'deveco-studio'),
      path.join(home, 'Applications', 'DevEco-Studio'));
  }
  return [...new Set(values)];
}

/** Directories that contain `sdk/` and `tools/`; macOS .app roots are expanded to Contents. */
export function studioRoots(env: NodeJS.ProcessEnv = process.env, platform: HostPlatform = process.platform,
                            home = os.homedir()): string[] {
  const explicit = envValue(env, 'DEVECO_CLI_STUDIO_PATH', platform) ?? envValue(env, 'DEVECO_HOME', platform);
  if (explicit) return [explicit];
  const roots: string[] = [];
  for (const value of defaultStudioHomes(env, platform, home)) {
    if (platform === 'darwin' && value.endsWith('.app')) roots.push(path.join(value, 'Contents'));
    roots.push(value);
  }
  return [...new Set(roots)];
}

export async function firstExisting(values: string[]): Promise<string | undefined> {
  for (const value of values) {
    if (await fs.stat(value).then(stat => stat.isDirectory() || stat.isFile(), () => false)) return value;
  }
  return undefined;
}

export function nodeRelative(platform: HostPlatform = process.platform): string {
  return platform === 'win32' ? 'node/node.exe' : 'node/bin/node';
}

export function npmCliCandidates(node: string, env: NodeJS.ProcessEnv = process.env,
                                 platform: HostPlatform = process.platform): string[] {
  const folder = path.dirname(node);
  const values = [envValue(env, 'npm_execpath', platform)];
  if (platform === 'win32') {
    values.push(path.join(folder, 'node_modules', 'npm', 'bin', 'npm-cli.js'));
    values.push(path.join(folder, '..', 'node_modules', 'npm', 'bin', 'npm-cli.js'));
    for (const name of ['npm.cmd', 'npm.exe']) for (const entry of pathEntries(env, platform))
      values.push(path.join(entry, name));
  } else {
    values.push(path.join(folder, '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'));
    for (const entry of pathEntries(env, platform)) values.push(path.join(entry, 'npm'));
  }
  return [...new Set(values.filter((value): value is string => Boolean(value)))];
}
