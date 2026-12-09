import fs from 'node:fs/promises';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
export async function hostSoak({ java, jar, studio, host, output, config, project, durationMs, mode }) {
  if (!Number.isSafeInteger(durationMs) || durationMs < 10000 || durationMs > 8 * 3600000) throw Error('HOST_SOAK_DURATION');
  const started = performance.now(), samples = [], rounds = [], children = new Set();
  const reportFile = path.join(output, 'host-soak.json');
  let nextRound = started;
  const owned = new Map();
  const ownedFile = path.join(output, "host-owned-children.json");
  const sample = () => {
    if (host.exitCode !== null) throw Error('HOST_SOAK_EXIT');
    const rssKb = Number(execFileSync('/bin/ps', ['-o', 'rss=', '-p', String(host.pid)], { encoding: 'utf8', timeout: 5000 }).trim());
    const threadText = execFileSync(path.join(studio, 'jbr/Contents/Home/bin/jcmd'), [String(host.pid), 'Thread.print'],
      { encoding: 'utf8', timeout: 15000, maxBuffer: 16 * 1024 * 1024 });
    const edtStates = [...threadText.matchAll(
      /^"AWT-EventQueue-[^"]*"[^\n]*\n[ \t]*java\.lang\.Thread\.State:[ \t]+([A-Z_]+)/gm
    )].map(match => match[1]);
    let childPids = [];
    try { childPids = execFileSync('/usr/bin/pgrep', ['-P', String(host.pid)], { encoding: 'utf8', timeout: 5000 }).trim().split('\n').filter(Boolean).map(Number); }
    catch (e) { if (e.status !== 1) throw e; }
    const collect = pid => {
      let descendants = [];
      try { descendants = execFileSync('/usr/bin/pgrep', ['-P', String(pid)], { encoding: 'utf8', timeout: 5000 }).trim().split('\n').filter(Boolean).map(Number); }
      catch (e) { if (e.status !== 1) throw e; }
      for (const child of descendants) {
        try { owned.set(child, { pid: child, identity: execFileSync('/bin/ps', ['-o', 'lstart=,comm=', '-p', String(child)], { encoding: 'utf8', timeout: 5000 }).trim() }); }
        catch (e) { if (e.status !== 1) throw e; }
        collect(child);
      }
    };
    collect(host.pid);
    childPids.forEach(pid => children.add(pid));
    samples.push({ elapsedMs: Math.round(performance.now() - started), rssMb: Math.round(rssKb / 1024), edtStates,
      threads: threadText.split('\n').filter(line => line.startsWith('"')).length, children: childPids.length });
  };
  const write = async status => {
    await fs.writeFile(ownedFile, JSON.stringify([...owned.values()], null, 2) + '\n');
    return fs.writeFile(reportFile, JSON.stringify({ schemaVersion: 'quallens.host-soak/1',
    startedAt: new Date(Date.now() - (performance.now() - started)).toISOString(), requestedMs: durationMs,
    elapsedMs: Math.round(performance.now() - started), status, samples, rounds,
    acceptance: status === 'passed' && durationMs >= 7200000 && rounds.length >= 6,
    boundary: 'One isolated DevEco process; repeated real Workbench tools/settings/docs/report UI regression, sampled RSS/EDT states/threads/owned children. No real model, physical IME, screen reader or API20 claim.' }, null, 2) + '\n');
  };
  try {
    while (performance.now() - started < durationMs) {
      sample();
      if (performance.now() >= nextRound) {
        const round = path.join(output, `soak-round-${rounds.length + 1}`); await fs.mkdir(round);
        const at = performance.now();
        execFileSync(java, ['-cp', `${jar}${path.delimiter}${path.join(studio, 'lib/*')}`, 'HostToolsCheck', String(host.pid), round, config, project, mode],
          { encoding: 'utf8', timeout: 720000, maxBuffer: 4 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
        if (!(await fs.readFile(path.join(round, 'result.txt'), 'utf8')).startsWith('PASS\n')) throw Error('HOST_SOAK_ROUND_FAILED');
        const ids = await fs.readFile(path.join(round, 'threads.txt'), 'utf8').catch(e => { if (e.code === 'ENOENT') return ''; throw e; });
        if (ids) await fs.appendFile(path.join(output, 'threads.txt'), '\n' + ids);
        rounds.push({ round: rounds.length + 1, elapsedMs: Math.round(performance.now() - started), durationMs: Math.round(performance.now() - at), status: 'passed' });
        nextRound = performance.now() + 60000;
        console.log(`Host soak: ${Math.round((performance.now() - started) / 60000)}min, ${rounds.length} UI rounds, RSS ${samples.at(-1).rssMb}MB, ${samples.at(-1).threads} threads`);
      }
      await write('running');
      await delay(Math.min(10000, Math.max(1, durationMs - (performance.now() - started))));
    }
    sample();
    if (durationMs >= 7200000 && rounds.length < 6) throw Error('HOST_SOAK_COVERAGE');
    if (samples.some(s => !Number.isFinite(s.rssMb) || s.rssMb > 4096 || s.threads > 512)) throw Error('HOST_SOAK_RESOURCE_LIMIT');
    await write('passed');
    return { reportFile, children: [...children] };
  } catch (e) { await write('failed'); throw e; }
}
