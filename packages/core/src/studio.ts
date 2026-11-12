import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

function envValue(env: NodeJS.ProcessEnv, key: string, platform: NodeJS.Platform): string | undefined {
  if (platform !== 'win32') return env[key];
  const actual = Object.keys(env).find(name => name.toLowerCase() === key.toLowerCase());
  return actual ? env[actual] : undefined;
}

/** DevEco Studio roots that contain `sdk/` and `tools/`, including Windows install locations. */
export function studioRoots(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform,
                            home = os.homedir()): string[] {
  const explicit = envValue(env, 'DEVECO_HOME', platform) ?? envValue(env, 'DEVECO_CLI_STUDIO_PATH', platform);
  if (explicit) return platform === 'darwin' && explicit.endsWith('.app') ?
    [path.join(explicit, 'Contents'), explicit] : [explicit];
  const homes: string[] = [];
  if (platform === 'darwin') {
    for (const value of ['/Applications/DevEco-Studio.app', path.join(home, 'Applications/DevEco-Studio.app')])
      homes.push(path.join(value, 'Contents'), value);
  } else if (platform === 'win32') {
    const local = envValue(env, 'LOCALAPPDATA', platform) ?? path.join(home, 'AppData', 'Local');
    for (const root of [envValue(env, 'ProgramFiles', platform), envValue(env, 'ProgramFiles(x86)', platform)])
      if (root) for (const name of ['DevEco Studio', 'DevEcoStudio', 'Huawei\\DevEco Studio', 'Huawei\\DevEcoStudio'])
        homes.push(path.join(root, name));
    for (const name of ['Huawei\\DevEco Studio', 'Huawei\\DevEcoStudio', 'Programs\\DevEco Studio'])
      homes.push(path.join(local, name));
  } else {
    homes.push('/opt/deveco-studio', '/usr/local/deveco-studio', path.join(home, 'deveco-studio'),
      path.join(home, 'Applications', 'DevEco-Studio'));
  }
  return [...new Set(homes)];
}

export function firstStudioRoot(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform,
                                home = os.homedir()): string {
  const roots = studioRoots(env, platform, home);
  return roots.find(value => fs.existsSync(value)) ?? roots[0] ?? '';
}

export function executableSuffix(platform: NodeJS.Platform = process.platform): string {
  return platform === 'win32' ? '.exe' : '';
}
