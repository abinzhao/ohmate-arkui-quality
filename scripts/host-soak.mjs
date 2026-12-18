import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFile, execFileSync, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { evaluateHostSoak, hourMs, idleMs } from './host-soak-budget.mjs';

const psEnv = { ...process.env, LC_ALL: 'C' };
const token = value => createHash('sha256').update(value).digest('hex');
const exec = promisify(execFile);
const atomicJson = async (file, data) => {
  const pending = file + '.pending';
  await fs.writeFile(pending, JSON.stringify(data, null, 2) + '\n');
  await fs.rename(pending, file);
};

function processes() {
  const rows = new Map();
  const out = execFileSync('/bin/ps', ['-axo', 'pid=,ppid=,rss=,lstart=,comm='],
    { encoding: 'utf8', env: psEnv, timeout: 5000, maxBuffer: 8 * 1024 * 1024 });
  for (const line of out.split('\n')) {
    const match = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S+\s+\S+\s+\d+\s+\d\d:\d\d:\d\d\s+\d{4}\s+\S.*)$/.exec(line);
    if (match) rows.set(Number(match[1]), { pid: Number(match[1]), ppid: Number(match[2]),
      rssBytes: Number(match[3]) * 1024, identity: match[4].trim() });
  }
  return rows;
}

export async function hostSoak({ java, jar, studio, host, output, config, project, durationMs, identity, signal, traceDocsWait = false, legacyWorkbench = false }) {
  if (!Number.isSafeInteger(durationMs) || durationMs < 10000 || durationMs > 2 * hourMs) throw Error('HOST_SOAK_DURATION');
  const full = durationMs === 2 * hourMs;
  if (full && traceDocsWait) throw Error('HOST_SOAK_DIAGNOSTIC_NOT_ACCEPTANCE');
  const spaced = full || traceDocsWait, quiet = spaced ? idleMs : 5000;
  const now = performance.now.bind(performance), started = now();
  const elapsed = () => Math.round(now() - started);
  const owned = new Map(), bridgeRoots = new Set(), pluginOwned = new Map(), samples = [], rounds = [], checkpoints = {};
  const reportFile = path.join(output, 'host-soak.json'), ownedFile = path.join(output, 'host-owned-children.json');
  const original = processes().get(host.pid);
  if (!original) throw Error('HOST_SOAK_PID');
  const hostToken = token(`${host.pid}:${original.identity}`);
  const view = row => ({ pid: row.pid, token: token(`${row.pid}:${row.identity}`) });
  const jcmd = path.join(studio, 'jbr/Contents/Home/bin/jcmd');
  const dump = async (command, ...args) => (await exec(jcmd, [String(host.pid), command, ...args],
    { encoding: 'utf8', timeout: 15000, maxBuffer: 16 * 1024 * 1024, signal })).stdout;
  const jvmThreads = async () => {
    const threadText = await dump('Thread.print');
    const names = [...threadText.matchAll(/^"([^"\n]+)"\s+#\d+/gm)].map(match => match[1]);
    if (!names.length) throw Error('HOST_SOAK_THREADS');
    return { threads: names.length, pluginThreads: names.filter(name => /^QualLens-/.test(name)).sort() };
  };
  const ownBridge = async directory => {
    const pid = Number((await fs.readFile(path.join(directory, 'bridge-pid.txt'), 'utf8')).trim());
    const row = processes().get(pid);
    if (!row || row.ppid !== host.pid || row.rssBytes <= 0) throw Error('HOST_SOAK_BRIDGE_IDENTITY');
    bridgeRoots.add(view(row).token);
  };
  const takeSample = async (afterGc = false) => {
    signal?.throwIfAborted();
    const { threads, pluginThreads } = await jvmThreads();
    const rows = processes(), current = rows.get(host.pid);
    if (!current || host.exitCode !== null || current.identity !== original.identity || current.rssBytes <= 0)
      throw Error('HOST_SOAK_PROCESS_CHANGED');
    let treeRssBytes = current.rssBytes;
    const descendants = [], pluginDescendants = [], pluginPids = new Set(), visited = new Set([host.pid]), parent = [host.pid];
    for (let i = 0; i < parent.length; i++) for (const row of rows.values()) if (row.ppid === parent[i] && !visited.has(row.pid)) {
      visited.add(row.pid); parent.push(row.pid); treeRssBytes += row.rssBytes;
      const item = view(row), process = { pid: row.pid, identity: row.identity };
      owned.set(item.token, process); descendants.push(item);
      if (bridgeRoots.has(item.token) || pluginOwned.has(item.token) || pluginPids.has(row.ppid)) {
        pluginPids.add(row.pid); pluginOwned.set(item.token, process); pluginDescendants.push(item);
      }
    }
    let heapUsedBytes;
    if (afterGc) {
      const text = await dump('GC.heap_info');
      const used = /\b(?:heap|generation)\b[^\n]*?\bused\s+(\d+)K\b/i.exec(text)?.[1];
      heapUsedBytes = Number(used) * 1024;
      if (!Number.isSafeInteger(heapUsedBytes) || heapUsedBytes <= 0) throw Error('HOST_SOAK_HEAP');
    }
    const sample = { elapsedMs: elapsed(), hostToken, rssBytes: current.rssBytes, treeRssBytes, threads, pluginThreads,
      descendants, pluginDescendants, ...(afterGc ? { heapUsedBytes } : {}) };
    samples.push(sample);
    return sample;
  };
  let status = 'running', disposal;
  const persist = async () => {
    await atomicJson(ownedFile, [...owned.values()]);
    await atomicJson(reportFile, { schemaVersion: 'quallens.host-soak/2', status, requestedMs: durationMs, elapsedMs: elapsed(),
      workload: 'workbench', host: { token: hostToken, pid: host.pid, build: identity.build },
      conditions: identity.conditions, checkpoints, samples, rounds,
      ...(traceDocsWait ? { diagnostic: 'docs-wait-trace', roundIdleMs: 60_000 } : {}),
      ...(disposal ? { disposal } : {}) });
  };
  const tick = async () => { await takeSample(); await persist(); };
  // 仅保留最近 8 份验证报告，避免长测轮次无限积累导致历史刷新反复解析上百 MiB JSON。
  const pruneProjectRuns = async () => {
    const runs = path.join(project, '.quallens/runs');
    const entries = await fs.readdir(runs, { withFileTypes: true }).catch(() => []);
    const files = await Promise.all(entries.filter(entry => entry.isFile() && entry.name.endsWith('.json')).map(async entry => {
      const file = path.join(runs, entry.name);
      return { file, mtime: (await fs.stat(file).catch(() => null))?.mtimeMs ?? 0 };
    }));
    files.sort((a, b) => b.mtime - a.mtime);
    for (const item of files.slice(8)) await fs.unlink(item.file).catch(() => {});
  };
  const waitTo = async target => {
    while (elapsed() < target) {
      await delay(Math.min(target - elapsed(), 20_000), undefined, { signal });
      if (elapsed() - (samples.at(-1)?.elapsedMs ?? 0) >= 20_000) await tick();
    }
  };
  const checkpoint = async (key, target) => {
    const idleFromMs = elapsed();
    await waitTo(Math.max(target, idleFromMs + quiet));
    if (!(await dump('GC.run')).includes('Command executed successfully')) throw Error('HOST_SOAK_GC');
    const gcAtMs = elapsed();
    const rows = [];
    for (let i = 0; i < 3; i++) {
      if (i) await delay(spaced ? 5000 : 1000, undefined, { signal });
      rows.push(await takeSample(true));
    }
    checkpoints[key] = { idleFromMs, gcAtMs, samples: rows };
    await persist();
    console.log(`Host soak ${key}: RSS ${(rows[1].rssBytes / 1e6).toFixed(2)} MB, ${rows[1].threads} threads, ${rows[1].descendants.length} descendants`);
  };
  const attach = async (mode, directory) => {
    const logfile = await fs.open(path.join(directory, 'agent.log'), 'w');
    const command = spawn(java, ['-cp', `${jar}${path.delimiter}${path.join(studio, 'lib/*')}`,
      'HostToolsCheck', String(host.pid), directory, config, project, mode],
      { stdio: ['ignore', logfile.fd, logfile.fd], signal, timeout: 720_000 });
    const done = new Promise((resolve, reject) => {
      command.once('error', reject);
      command.once('exit', code => resolve(code));
    });
    // 等待任务时一样采样，避免最长的 UI 轮次在 RSS 曲线上留下盲区。
    try {
      const running = Symbol('running');
      let code;
      do {
        const controller = new AbortController();
        try {
          code = await Promise.race([done, delay(20_000, running, { signal: controller.signal })]);
          if (code === running) await tick();
        } finally { controller.abort(); }
      } while (code === running);
      if (code !== 0 || !(await fs.readFile(path.join(directory, 'result.txt'), 'utf8')).startsWith('PASS\n'))
        throw Error(`HOST_SOAK_ROUND_FAILED: ${directory}`);
    } finally {
      if (command.exitCode === null && command.signalCode === null) {
        command.kill('SIGTERM');
        await new Promise(resolve => command.once('close', resolve));
      }
      await logfile.close();
    }
  };
  const exerciseUntil = async (target, firstround = false) => {
    let due = elapsed(), first = firstround;
    while (first || elapsed() < target - quiet - 45_000) {
      first = false;
      const directory = path.join(output, `soak-round-${rounds.length + 1}`);
      await fs.mkdir(directory);
      const startedMs = elapsed();
      await attach(traceDocsWait ? 'soak-workbench-docs-trace' : legacyWorkbench ? 'soak-workbench-legacy' : 'soak-workbench', directory);
      await ownBridge(directory);
      const ids = await fs.readFile(path.join(directory, 'threads.txt'), 'utf8').catch(error => {
        if (error.code === 'ENOENT') return ''; throw error;
      });
      if (ids) await fs.appendFile(path.join(output, 'threads.txt'), '\n' + ids);
      rounds.push({ round: rounds.length + 1, startedMs, finishedMs: elapsed(), status: 'passed' });
      await pruneProjectRuns();
      await tick();
      console.log(`Host soak round ${rounds.length}: ${Math.floor(elapsed() / 60000)} min elapsed`);
      due = Math.min(elapsed() + (spaced ? 60_000 : 0), target - quiet - 45_000);
      await waitTo(due);
    }
  };
  try {
    await ownBridge(output);
    await tick();
    await checkpoint('baseline', elapsed());
    if (full) {
      const base = checkpoints.baseline.gcAtMs;
      await exerciseUntil(base + hourMs);
      await checkpoint('hour1', base + hourMs);
      await exerciseUntil(base + 2 * hourMs);
      await checkpoint('hour2', base + 2 * hourMs);
    } else {
      const end = elapsed() + durationMs;
      await exerciseUntil(end, true);
      await checkpoint('shortEnd', end);
    }
    const closeDir = path.join(output, 'soak-close-project');
    await fs.mkdir(closeDir);
    await attach('soak-close-project', closeDir);
    // 检查宿主仍活着时的自然释放；强制回收只能作为夹具兜底。
    const deadline = elapsed() + 30_000;
    do {
      const row = await takeSample();
      const rows = processes();
      const survivingDescendants = [...pluginOwned.values()].filter(item => rows.get(item.pid)?.identity === item.identity).map(view);
      disposal = { hostToken, projectClosed: true, pluginThreads: row.pluginThreads, survivingDescendants, elapsedMs: row.elapsedMs };
      if (!row.pluginThreads.length && !survivingDescendants.length) break;
      await delay(1000, undefined, { signal });
    } while (elapsed() < deadline);
    if (disposal.pluginThreads.length || disposal.survivingDescendants.length) throw Error('HOST_SOAK_DISPOSAL_LEAK');
    status = 'pending-cleanup'; await persist();
  } catch (error) {
    status = signal?.aborted ? 'interrupted' : 'failed';
    await persist();
    throw error;
  }
}

export async function finishHostSoak(output, cleanup) {
  const file = path.join(output, 'host-soak.json');
  const report = await fs.readFile(file, 'utf8').then(JSON.parse).catch(error => {
    if (error.code === 'ENOENT') return undefined;
    throw error;
  });
  if (!report) return;
  report.cleanup = { hostToken: report.host.token, ...cleanup };
  if (report.status === 'pending-cleanup') report.status = cleanup.status === 'passed' ? 'passed' : 'failed';
  await atomicJson(file, report);
  const result = evaluateHostSoak(report);
  return { ...result, reportFile: file };
}
