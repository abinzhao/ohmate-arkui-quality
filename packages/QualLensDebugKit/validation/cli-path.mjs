import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';

function onPath(name) {
  for (const folder of (process.env.PATH ?? '').split(path.delimiter).filter(Boolean)) {
    const candidate = path.join(folder, name);
    if (fs.existsSync(candidate)) return candidate;
  }
  return undefined;
}

/** Resolve the npm shim to its JS entry so Windows never needs a shell to launch devecocli. */
export function devecoCli() {
  const shim = process.platform === 'win32' ? (onPath('devecocli.cmd') ?? onPath('devecocli.exe')) : onPath('devecocli');
  if (!shim) throw Error('DEVECO_CLI_UNAVAILABLE: devecocli not found on PATH');
  if (/\.exe$/i.test(shim)) return shim;
  if (/\.(?:cmd|bat)$/i.test(shim)) {
    const sibling = path.join(path.dirname(shim), 'node_modules', '@deveco', 'deveco-cli', 'cli.js');
    if (fs.existsSync(sibling)) return sibling;
    const text = fs.readFileSync(shim, 'utf8').slice(0, 64 * 1024);
    const match = /(?:^|[\\/])node_modules[\\/]@deveco[\\/]deveco-cli[\\/]cli\.js/i.exec(text);
    if (match) return path.join(path.dirname(shim), match[0].replace(/^[\\/]/, ''));
    throw Error('DEVECO_CLI_IMPLEMENTATION: 无法从 devecocli.cmd 解析 cli.js');
  }
  return fs.realpathSync(shim);
}

export function runDeveco(args, options = {}) {
  const cli = devecoCli();
  return /\.(?:mjs|cjs|js)$/i.test(cli) ? execFileSync(process.execPath, [cli, ...args], options) : execFileSync(cli, args, options);
}

export function spawnDeveco(args, options = {}) {
  const cli = devecoCli();
  return spawnSync(/\.(?:mjs|cjs|js)$/i.test(cli) ? process.execPath : cli,
    /\.(?:mjs|cjs|js)$/i.test(cli) ? [cli, ...args] : args, options);
}
