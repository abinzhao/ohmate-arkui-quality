import { execFile, spawn } from 'node:child_process';
import { constants } from 'node:fs';
import fs from 'node:fs/promises';
import { createServer } from 'node:net';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';

const execute = promisify(execFile);
const args = process.argv.slice(2);
if (process.platform !== 'darwin' || args.length !== 1 || args[0] !== '--live-host') {
  console.error('用法（macOS，有图形会话）：pnpm run test dsh-desktop-smoke.mjs --live-host');
  process.exit(2);
}

const bundle = '/Applications/DeepSeek Harness.app/Contents';
const app = path.join(bundle, 'MacOS/DeepSeek Harness');
await fs.access(app, constants.X_OK);
const { stdout: version } = await execute('/usr/libexec/PlistBuddy',
  ['-c', 'Print :CFBundleShortVersionString', path.join(bundle, 'Info.plist')]);
// Chromium 单实例套接字有路径长度限制。只使用本次创建的独立 HOME、DSH 和 Chromium 配置。
const root = await fs.realpath(await fs.mkdtemp('/private/tmp/quallens-dsh-'));
const home = path.join(root, 'home'), dshHome = path.join(root, 'dsh'), userData = path.join(root, 'u');
let refusedRequests = 0, child, finished, logTail = '', report;
const sockets = new Set();
const abort = new AbortController();
const interrupt = () => abort.abort();
process.once('SIGINT', interrupt);
process.once('SIGTERM', interrupt);

// 路由支持这些代理设置的 HTTP(S) 流量至本机，不转发、不收集请求内容。
// 这是合成启动验收的进程级设置，不替代系统层断网。
const proxy = createServer(socket => {
  sockets.add(socket);
  socket.setTimeout(1000, () => socket.destroy());
  socket.on('error', () => socket.destroy());
  socket.once('close', () => sockets.delete(socket));
  socket.once('data', () => {
    refusedRequests++;
    socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
  });
});

async function renderers(parent) {
  const { stdout } = await execute('/bin/ps', ['-axo', 'pid=,ppid=,command='], { maxBuffer: 4 * 1024 * 1024 });
  return stdout.split('\n').flatMap(line => {
    const fields = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line);
    if (!fields || Number(fields[2]) !== parent || !fields[3].includes('/DeepSeek Harness Helper (Renderer).app/') ||
        !/(?:^|\s)--type=renderer(?:\s|$)/.test(fields[3])) return [];
    return [{ pid: Number(fields[1]), sandbox: /(?:^|\s)--seatbelt-client=/.test(fields[3]) &&
      !/(?:^|\s)--(?:no-sandbox|disable-setuid-sandbox)(?:[=\s]|$)/.test(fields[3]) }];
  });
}

function signalOwnedGroup(signal) {
  if (!child?.pid) return;
  try { process.kill(-child.pid, signal); }
  catch (error) { if (error.code !== 'ESRCH') throw error; }
}

try {
  await Promise.all([home, dshHome, userData].map(folder => fs.mkdir(folder, { mode: 0o700 })));
  await new Promise((resolve, reject) => {
    proxy.once('error', reject);
    proxy.listen(0, '127.0.0.1', resolve);
  });
  const localProxy = `http://127.0.0.1:${proxy.address().port}`;
  const env = {
    PATH: '/usr/bin:/bin:/usr/sbin:/sbin', HOME: home, CFFIXED_USER_HOME: home,
    DSH_HOME: dshHome, XDG_CONFIG_HOME: home, XDG_DATA_HOME: home, XDG_CACHE_HOME: home, TMPDIR: root,
    NODE_USE_ENV_PROXY: '1', HTTP_PROXY: localProxy, HTTPS_PROXY: localProxy, ALL_PROXY: localProxy,
    http_proxy: localProxy, https_proxy: localProxy, all_proxy: localProxy,
    NO_PROXY: 'localhost,127.0.0.1,::1', no_proxy: 'localhost,127.0.0.1,::1',
  };
  // 直接启动 Electron。外层 sandbox-exec 会使 Chromium 的 Seatbelt 初始化返回 EPERM。
  child = spawn(app, [`--user-data-dir=${userData}`, '--enable-logging=stderr',
    `--proxy-server=${localProxy}`, '--proxy-bypass-list=localhost;127.0.0.1;[::1]',
    '--disable-background-networking', '--disable-component-update'], {
    cwd: root, env, detached: true, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let exit, crash;
  finished = new Promise(resolve => {
    child.once('error', error => { exit = error.code ?? 'SPAWN_FAILED'; resolve(true); });
    child.once('exit', (code, signal) => { exit = code ?? signal; resolve(true); });
  });
  const observe = chunk => {
    logTail = (logTail + chunk.toString()).slice(-16 * 1024);
    if (logTail.includes('sandbox initialization failed: Operation not permitted')) crash = 'DSH_RENDERER_SANDBOX_EPERM';
    else if (/Desktop renderer exited: (?:crashed|abnormal-exit|launch-failed)/.test(logTail)) crash ??= 'DSH_RENDERER_CRASH';
    else if (/Failed to create.*(?:instance\.sock|SingletonSocket)|Failed to bind.*instance\.sock/.test(logTail))
      crash ??= 'DSH_INSTANCE_SOCKET';
  };
  child.stdout.on('data', observe);
  child.stderr.on('data', observe);
  const seen = new Map(), startedAt = performance.now();
  let stableRenderers = 0;
  while (!abort.signal.aborted && exit === undefined && !crash && performance.now() - startedAt < 20_000) {
    let current;
    try { current = await renderers(child.pid); }
    catch (error) {
      if (!['EPERM', 'EACCES'].includes(error.code)) throw error;
      await Promise.race([finished, delay(800)]);
      crash ??= 'DSH_PROCESS_INSPECTION_DENIED';
      break;
    }
    if (current.some(entry => !entry.sandbox)) { crash = 'DSH_RENDERER_SANDBOX_NOT_CONFIRMED'; break; }
    const now = performance.now();
    const next = new Map(current.map(({ pid }) => [pid, seen.get(pid) ?? now]));
    seen.clear();
    for (const entry of next) seen.set(...entry);
    stableRenderers = [...seen.values()].filter(first => now - first >= 5000).length;
    if (stableRenderers > 0) break;
    await delay(500);
  }
  const code = crash ?? (abort.signal.aborted ? 'DSH_STARTUP_CANCELLED' : exit !== undefined ? 'DSH_DESKTOP_EXIT'
    : stableRenderers > 0 ? 'OK' : 'DSH_RENDERER_NOT_READY');
  report = { status: code === 'OK' ? 'passed' : 'failed', code, host: version.trim(),
    stableRenderers, minimumStableMs: 5000, refusedProxyRequests: refusedRequests };
} finally {
  try {
    if (child?.pid) {
      signalOwnedGroup('SIGTERM');
      if (!await Promise.race([finished, delay(2500, false, { ref: false })])) {
        signalOwnedGroup('SIGKILL');
        await finished;
      }
    }
  } finally {
    for (const socket of sockets) socket.destroy();
    if (proxy.listening) await new Promise(resolve => proxy.close(resolve));
    process.removeListener('SIGINT', interrupt);
    process.removeListener('SIGTERM', interrupt);
    await fs.rm(root, { recursive: true, force: true });
  }
}
console.log(JSON.stringify(report));
if (report.status !== 'passed') process.exitCode = report.code === 'DSH_STARTUP_CANCELLED' ? 130 : 1;
