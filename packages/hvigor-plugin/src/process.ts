import fs from 'node:fs';
import path from 'node:path';
import { spawn, type ChildProcess, type SpawnOptions } from 'node:child_process';

function onPath(name: string): string | undefined {
  for (const folder of (process.env.PATH ?? '').split(path.delimiter).filter(Boolean)) {
    const candidate = path.join(folder, name);
    if (fs.existsSync(candidate)) return candidate;
  }
  return undefined;
}

function cliScript(command: string): string | undefined {
  if (/\.(?:mjs|cjs|js)$/i.test(command)) return command;
  const shim = process.platform === 'win32' ? (onPath('devecocli.cmd') ?? onPath('devecocli.exe')) : onPath('devecocli');
  if (!shim) return undefined;
  if (/\.exe$/i.test(shim)) return shim;
  const sibling = path.join(path.dirname(shim), 'node_modules', '@deveco', 'deveco-cli', 'cli.js');
  if (fs.existsSync(sibling)) return sibling;
  const text = fs.readFileSync(shim, 'utf8').slice(0, 64 * 1024);
  const match = /(?:^|[\\/])node_modules[\\/]@deveco[\\/]deveco-cli[\\/]cli\.js/i.exec(text);
  return match ? path.join(path.dirname(shim), match[0].replace(/^[\\/]/, '')) : undefined;
}

/** Spawn devecocli without a shell on POSIX; on Windows resolve the npm shim to its JS implementation. */
export function spawnDeveco(command: string, args: string[], options: SpawnOptions): ChildProcess {
  if (process.platform !== 'win32') return spawn(command, args, options);
  const script = cliScript(command);
  if (!script) throw Error('DEVECO_CLI_UNAVAILABLE: 未找到 devecocli.cmd 或 @deveco/deveco-cli/cli.js');
  if (/\.exe$/i.test(script)) return spawn(script, args, options);
  return spawn(process.execPath, [script, ...args], options);
}

export function stopProcessTree(child: ChildProcess, force = false): void {
  if (!child.pid) return;
  if (process.platform !== 'win32') {
    try { process.kill(-child.pid, force ? 'SIGKILL' : 'SIGTERM'); } catch { /* already exited */ }
    return;
  }
  const killer = spawn(path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'taskkill.exe'),
    ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
  killer.once('error', () => { try { child.kill('SIGKILL'); } catch { /* already exited */ } });
}
