/**
 * DevEco Testing passthrough.
 *
 * The official client reports a `[REPORT] <dir>` line but exits 0 even when the
 * service concludes a failure, so QualLens only builds the command line and
 * parses observable markers. A verdict is never inferred from the exit code.
 */
export interface TestingServiceRow {
  service: string;
  serviceKey: string;
  status: string;
  version?: string;
  latest?: string;
}

export interface TestingRunOptions {
  service: string;
  bundleName: string;
  device: string;
  /** Minutes passed through as `--duration`. */
  duration?: number;
  /** Comma-separated service test types, for example `performance,stability`. */
  type?: string;
}

export interface TestingRunParse {
  taskId?: string;
  reportDir?: string;
  reportGenerated: boolean;
  errorCode?: string;
  hasError: boolean;
  bundleName?: string;
  duration?: number;
}

const SERVICE = /^[A-Za-z][\w.-]{0,63}$/;
const BUNDLE = /^[A-Za-z][\w]*(?:\.[A-Za-z][\w]*){1,15}$/;
const TYPE = /^[a-z][a-z0-9-]{0,31}(?:,[a-z][a-z0-9-]{0,31}){0,7}$/;

export function testingListArguments(): string[] {
  return ['testing', 'list'];
}

export function testingRunArguments(options: TestingRunOptions): string[] {
  if (!SERVICE.test(options.service)) throw Error('TESTING_SERVICE');
  if (!BUNDLE.test(options.bundleName)) throw Error('TESTING_BUNDLE');
  if (!options.device || options.device.length > 128 || /[\u0000-\u001f]/.test(options.device))
    throw Error('TESTING_DEVICE');
  const args = ['testing', 'run', options.service, '--package', options.bundleName,
    '--sn', options.device, '--yes'];
  if (options.duration !== undefined) {
    if (!Number.isInteger(options.duration) || options.duration < 1 || options.duration > 1440)
      throw Error('TESTING_DURATION');
    args.push('--duration', String(options.duration));
  }
  if (options.type !== undefined) {
    if (!TYPE.test(options.type)) throw Error('TESTING_TYPE');
    args.push('--type', options.type);
  }
  return args;
}

/** Parse the `testing list` table; rows without a service key are headers or notes. */
export function parseTestingList(text: string): TestingServiceRow[] {
  const rows: TestingServiceRow[] = [];
  for (const line of text.split('\n')) {
    if (!line.includes('|') || rows.length >= 64) continue;
    const cells = line.split('|').map(cell => cell.trim());
    // A leading/trailing pipe produces empty edge cells; drop them before reading columns.
    while (cells.length && cells[0] === '') cells.shift();
    while (cells.length && cells[cells.length - 1] === '') cells.pop();
    if (cells.length < 5) continue;
    const [service, serviceKey, version, latest, status] = cells as [string, string, string, string, string];
    if (!serviceKey || serviceKey === 'ServiceKey' || !SERVICE.test(serviceKey)) continue;
    rows.push({ service, serviceKey, status,
      ...(version && version !== '-' ? { version } : {}),
      ...(latest && latest !== '-' ? { latest } : {}) });
  }
  return rows;
}

function reportPath(line: string): string | undefined {
  const marker = '报告已生成';
  const at = line.indexOf(marker);
  const raw = at >= 0 ? line.slice(at + marker.length) : line.replace(/^\[REPORT\]/, '');
  const trimmed = raw.replace(/^[:：\s]+/, '').trim();
  return trimmed === '' ? undefined : trimmed.slice(0, 4096);
}

/** Only observable markers: a report path, a task id and an explicit error. */
export function parseTestingRun(text: string): TestingRunParse {
  const outcome: TestingRunParse = { reportGenerated: false, hasError: /\[ERROR\]/.test(text) };
  const taskId = /\[TASK_START\][^\n]*?taskId=([\w-]+)/.exec(text)?.[1] ?? /\[TASK_END\]\s+([\w-]+)/.exec(text)?.[1];
  if (taskId) outcome.taskId = taskId;
  const errorCode = /\[(?:ERROR|ERROR_CODE)\]\s*([A-Za-z0-9_.-]{1,64})/.exec(text)?.[1];
  if (errorCode) outcome.errorCode = errorCode;
  const reportLine = text.split('\n').find(line => line.includes('[REPORT]'));
  if (reportLine !== undefined) {
    outcome.reportGenerated = true;
    const dir = reportPath(reportLine);
    if (dir) outcome.reportDir = dir;
  }
  const bundle = /测试应用[:：]\s*(\S+)/.exec(text)?.[1];
  if (bundle) outcome.bundleName = bundle.slice(0, 200);
  const duration = /测试时长[:：]\s*(\d+)\s*分钟/.exec(text)?.[1];
  if (duration) outcome.duration = Number.parseInt(duration, 10);
  return outcome;
}
