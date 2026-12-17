export const hourMs = 3_600_000;
export const idleMs = 60_000;
const validHash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const nonnegative = value => Number.isSafeInteger(value) && value >= 0;
const positive = value => nonnegative(value) && value > 0;
const conditionHashes = ['pluginSha256', 'fixtureSha256', 'sdkSha256', 'machineSha256', 'validationSha256'];
const median = values => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
const ordered = (items, key) => items.every((item, i) => !i || item[key] > items[i - 1][key]);

/** 复算宿主原始样本，不信任报告自带的通过标记或趋势。 */
export function evaluateHostSoak(report) {
  const incomplete = reason => ({ code: 2, detail: reason });
  const failed = reason => ({ code: 1, detail: reason });
  if (report?.schemaVersion !== 'quallens.host-soak/2') return incomplete('缺少新版宿主长测报告');
  if (report.status === 'failed') return failed('真实宿主运行、释放或清理失败');
  const { host, conditions, checkpoints, samples, rounds, disposal, cleanup } = report;
  if (report.status !== 'passed' || report.requestedMs !== 2 * hourMs || report.workload !== 'workbench' ||
    !validHash(host?.token) || !positive(host?.pid) || typeof host.build !== 'string' || !host.build.trim() ||
    !conditionHashes.every(key => validHash(conditions?.[key])))
    return incomplete('缺少两小时真实工作台运行或产物、机器、SDK、工程身份');
  const processList = list => Array.isArray(list) && list.every(item => positive(item?.pid) && validHash(item.token));
  const threadList = list => Array.isArray(list) && list.every(item => typeof item === 'string' && /^QualLens-/.test(item));
  const sample = row => row?.hostToken === host.token && nonnegative(row.elapsedMs) && positive(row.rssBytes) &&
    positive(row.treeRssBytes) && row.treeRssBytes >= row.rssBytes && positive(row.threads) &&
    threadList(row.pluginThreads) && processList(row.descendants) && processList(row.pluginDescendants) &&
    row.pluginDescendants.every(item => row.descendants.some(child => child.pid === item.pid && child.token === item.token));
  const windows = ['baseline', 'hour1', 'hour2'].map(key => checkpoints?.[key]);
  const checkpoint = point => nonnegative(point?.idleFromMs) && nonnegative(point.gcAtMs) &&
    point.gcAtMs - point.idleFromMs >= idleMs && Array.isArray(point.samples) && point.samples.length === 3 &&
    point.samples.every(item => sample(item) && positive(item.heapUsedBytes) && item.elapsedMs >= point.gcAtMs &&
      item.elapsedMs <= point.gcAtMs + 60_000) && ordered(point.samples, 'elapsedMs') &&
    point.samples[2].elapsedMs - point.samples[0].elapsedMs >= 10_000;
  if (!windows.every(checkpoint) || !windows.every((point, i) => {
    const delta = point.gcAtMs - windows[0].gcAtMs;
    return delta >= i * hourMs && delta <= i * hourMs + 120_000;
  })) return incomplete('缺少基线、1h、2h 同条件空闲及 GC 后的有效样本');
  const [baseline, hour1, hour2] = windows;
  if (!baseline.samples.some(item => item.pluginThreads.length > 0 && item.pluginDescendants.length > 0))
    return incomplete('预热后未观察到 QualLens 线程与 Bridge 子进程，无法验证释放');
  if (!Array.isArray(samples) || !samples.length || !samples.every(sample) || !ordered(samples, 'elapsedMs') ||
    samples[0].elapsedMs > baseline.samples[2].elapsedMs + 60_000 ||
    samples.at(-1).elapsedMs < hour2.gcAtMs - 60_000 ||
    samples.some((item, i) => i > 0 && item.elapsedMs - samples[i - 1].elapsedMs > 120_000))
    return incomplete('宿主 RSS 曲线不连续');
  if (!Array.isArray(rounds) || !rounds.every((round, i) => round?.round === i + 1 && round.status === 'passed' &&
    nonnegative(round.startedMs) && round.startedMs < round.finishedMs && nonnegative(round.finishedMs) &&
    round.startedMs >= baseline.samples[2].elapsedMs && (i === 0 || rounds[i - 1].finishedMs <= round.startedMs) &&
    round.finishedMs < hour2.idleFromMs) ||
    [hour1, hour2].some((point, i) => rounds.filter(r => r.startedMs > windows[i].samples[2].elapsedMs &&
      r.finishedMs <= point.idleFromMs).length < 6) ||
    rounds.some(r => [hour1, hour2].some(p => r.startedMs < p.samples[2].elapsedMs && r.finishedMs > p.idleFromMs)))
    return incomplete('缺少每小时的真实工作台回归，或空闲窗口与任务重叠');
  if (disposal?.hostToken !== host.token || !nonnegative(disposal.elapsedMs) ||
    disposal.elapsedMs <= hour2.samples[2].elapsedMs || typeof disposal.projectClosed !== 'boolean' ||
    !threadList(disposal.pluginThreads) || !processList(disposal.survivingDescendants) ||
    cleanup?.hostToken !== host.token || typeof cleanup.hostExited !== 'boolean' || typeof cleanup.sameInputs !== 'boolean' ||
    !nonnegative(cleanup.remaining) || !['passed', 'failed'].includes(cleanup.status))
    return incomplete('缺少同一宿主关闭工程与退出后的线程、进程清理回执');
  if (!disposal.projectClosed || disposal.pluginThreads.length || disposal.survivingDescendants.length ||
    !cleanup.hostExited || cleanup.remaining > 0 || cleanup.status !== 'passed')
    return failed('关闭工程或宿主退出后仍有遗留资源');
  if (!cleanup.sameInputs) return incomplete('试验起止的工程、包或验证器身份不同');
  const rssDelta = median(hour1.samples.map(s => s.rssBytes)) - median(baseline.samples.map(s => s.rssBytes));
  if (rssDelta > 120_000_000) return failed(`1h RSS 增量 ${(rssDelta / 1e6).toFixed(2)} MB 超过 120 MB`);
  for (const [metric, label] of [['rssBytes', '宿主 RSS'], ['treeRssBytes', '进程树 RSS'], ['heapUsedBytes', 'GC 后堆用量']]) {
    if (windows.slice(1).every((point, i) => Math.min(...point.samples.map(s => s[metric])) >
      Math.max(...windows[i].samples.map(s => s[metric])))) return failed(`${label} 在三个空闲窗口持续增长`);
  }
  return { code: 0, detail: `1h RSS 增量 ${(rssDelta / 1e6).toFixed(2)} MB；${rounds.length} 轮，GC 后无连续增长，关闭工程无资源遗留` };
}
