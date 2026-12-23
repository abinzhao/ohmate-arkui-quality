import { fileIo } from '@kit.CoreFileKit';
import { IssueArchive, IssueFile, ImportedIssue } from './IssueArchive';
import { SystemArchiveCodec } from './PlatformArchive';
import { SandboxFiles } from './PlatformStorage';
import { SessionJournal, SessionRecord } from './SessionJournal';
import { EventStore } from './EventStore';
import { Network } from './Network';
import { PerformanceMonitor, CaptureRecord, PerformanceSample } from './Performance';
import { CrashCase, SystemFaultCollector } from './PlatformDiagnostics';
import { RuntimeInfoSnapshot } from './RuntimeInfo';
import { errorText, validId } from './RuntimeTypes';


interface ContextAction { timestamp: number; kind: string; module: string; page: string; windowId: string;
  configVersion: number; text: string }
interface CrashContext { schemaVersion: number; session: string; build: string; page: string;
  navigationStack: string[]; configVersion: number; memory: PerformanceSample[]; thermal: string;
  lastActions: ContextAction[]; missing: string[] }
interface ExportSelection { session: SessionRecord; crash?: CrashCase; detached: boolean; current: boolean }

export class IssueExport {
  private files: SandboxFiles;
  private filesDir: string;
  private scope: string;
  private codec: SystemArchiveCodec = new SystemArchiveCodec();
  private archive: IssueArchive = new IssueArchive(this.codec);
  private busy: boolean = false;
  constructor(files: SandboxFiles, filesDir: string, scope: string = 'entry') {
    if (!validId(scope)) { throw new Error('EXPORT_SCOPE'); }
    this.files = files; this.filesDir = filesDir; this.scope = scope;
  }
  private select(journal: SessionJournal, faults: SystemFaultCollector, crashId: string,
    active: SessionRecord): ExportSelection {
    if (!crashId) { return { session: active, detached: false, current: true }; }
    const crash = faults.list().find((item) => item.id === crashId);
    if (!crash) { throw new Error('CRASH_UNAVAILABLE'); }
    if (crash.session === active.identity.session) {
      return { session: active, crash: crash, detached: false, current: true };
    }
    const previous = journal.previous();
    if (previous && crash.session && previous.identity.session === crash.session) {
      return { session: previous, crash: crash, detached: false, current: false };
    }
    return { session: active, crash: crash, detached: true, current: false };
  }
  preview(journal: SessionJournal, events: EventStore, performance: PerformanceMonitor,
    faults: SystemFaultCollector, raw: boolean, crashId: string): string {
    const selected = this.select(journal, faults, crashId, journal.snapshot());
    const session = selected.session;
    const logs = selected.current ? events.logs() : session.events.filter((item) => item.kind === 'log');
    const window = selected.detached ? '缺失（没有匹配的落盘会话）' : logs.length ?
      new Date(logs[0].timestamp).toISOString() + ' 至 ' + new Date(logs[logs.length - 1].timestamp).toISOString() :
      '缺失（对应会话没有保留日志）';
    const samples = selected.current ? String(performance.samples().length) + ' 份性能采样' : '缺失（不会混入当前会话采样）';
    const count = selected.current ? performance.snapshots().filter(item => item.raw && !item.error).length : 0;
    const build = selected.detached ? '' : session.identity.build;
    return '构建：' + (build || '缺失（没有可关联的构建身份）') + '\n日志窗口：' + window +
      '\n采样：' + samples + '\n网络：' + (selected.current ? '结构化脱敏 HAR' : '不包含当前会话网络') +
      '\n脱敏：常见凭据字段已遮罩；导出前仍应检查业务内容。' +
      '\n原始 Heap：' + (raw && count ? '待授权的附件 ' + count + ' 份，无法保证脱敏' : '不包含') +
      '\n缺失项会随问题包保存。';
  }
  async create(journal: SessionJournal, events: EventStore, network: Network, performance: PerformanceMonitor,
    faults: SystemFaultCollector, info: RuntimeInfoSnapshot, includeRawHeap: boolean = false,
    rawConfirmed: boolean = false, crashId: string = ''): Promise<string> {
    if (this.busy) { throw new Error('EXPORT_BUSY'); }
    if (includeRawHeap && !rawConfirmed) { throw new Error('RAW_HEAP_EXPORT_CONFIRMATION_REQUIRED'); }
    this.busy = true;
    try {
      const missing: string[] = info.missing.slice();
      const selection = this.select(journal, faults, crashId, await journal.committed());
      const session = selection.session;
      const crash = selection.crash;
      if (crash) {
        if (!selection.current) {
          if (selection.detached) {
            const archive = await this.archive.createFaultlog(crash.bundle, crash.stack,
              ['没有匹配的落盘会话，仅保存系统故障证据。', ...crash.missing]);
            await this.files.writeBytes('last-issue.zip', archive);
            return this.files.path('last-issue.zip');
          }
          missing.push('历史Crash仅包含其落盘轨迹；当前网络/性能/设备快照没有混入历史会话');
        }
        missing.push('Crash最后成功落盘时间: ' + crash.lastFlushedAt);
        missing.push(...crash.missing);
      }
      const attachments: IssueFile[] = [];
      const currentSession = selection.current;
      if (currentSession) {
        attachments.push(this.text('logs.txt', events.exportLogs()), this.text('network.har', network.exportHar()),
          this.text('performance.json', JSON.stringify(performance.samples())), this.text('device.json', JSON.stringify(info)));
        attachments.push(this.text('timings.json', JSON.stringify(performance.timings())));
        const captures = performance.snapshots();
        attachments.push(this.text('snapshots.json', JSON.stringify(captures)));
        for (let i = 0; i < captures.length; i++) {
          const capture = captures[i];
          if (!capture.raw || capture.error) { continue; }
          if (!includeRawHeap) { missing.push('原始Heap未确认导出: ' + capture.timestamp); continue; }
          try { attachments.push({ name: 'heap-' + i + '.heapsnapshot', data: await this.readHeap(capture) }); }
          catch (error) { missing.push('Heap附件缺失: ' + errorText(error as Error)); }
        }
      }
      const crashRows = crash ? [crash] : faults.list().filter((item) => item.session === session.identity.session);
      if (crashRows.length > 1) { throw new Error('同一会话存在多个 Crash，请从列表选择一个后导出'); }
      attachments.push(this.text('crashes.json', JSON.stringify(crashRows)));
      attachments.push(this.text('context.json', JSON.stringify(this.context(session, performance, info, currentSession))));
      if (session.stats.overwritten || session.stats.dropped) { missing.push('轨迹受容量或时间窗限制，见session.stats'); }
      if (session.flushedAt - session.identity.startedAt < 60000) { missing.push('会话不足60秒'); }
      const result = await this.archive.create(session, attachments, missing);
      // A fixed export slot bounds retained disk use. UI exposes the saved path and a copy action.
      await this.files.writeBytes('last-issue.zip', result);
      return this.files.path('last-issue.zip');
    } finally { this.busy = false; }
  }
  private text(name: string, text: string): IssueFile { return { name: name, data: this.codec.encode(text) }; }
  /** Bounded crash context: observed page/config/memory only; absent fields stay missing. */
  private context(session: SessionRecord, performance: PerformanceMonitor,
    info: RuntimeInfoSnapshot, currentSession: boolean): CrashContext {
    const timeline = session.events.slice(-200);
    const pages: string[] = [];
    timeline.forEach((event) => { if (event.kind === 'page' && event.page && pages[pages.length - 1] !== event.page) {
      pages.push(event.page);
    } });
    const samples: PerformanceSample[] = currentSession ? performance.samples().slice(-3) : [];
    const missing: string[] = currentSession ? info.missing.slice() : ['历史会话未包含当前设备、内存或性能采样'];
    if (!pages.length) { missing.push('页面/导航上下文缺失'); }
    if (!samples.length) { missing.push('内存/性能上下文缺失'); }
    missing.push('热状态未采集');
    return {
      schemaVersion: 2,
      session: session.identity.session,
      build: session.identity.build,
      page: pages.length ? pages[pages.length - 1] : '',
      navigationStack: pages.slice(-8),
      configVersion: timeline.length ? timeline[timeline.length - 1].configVersion : 0,
      memory: samples,
      thermal: 'missing',
      lastActions: timeline.slice(-20).map((event): ContextAction => ({
        timestamp: event.timestamp, kind: event.kind, module: event.module, page: event.page,
        windowId: event.windowId, configVersion: event.configVersion, text: event.text.slice(0, 500)
      })),
      missing: missing
    };
  }
  private async readHeap(capture: CaptureRecord): Promise<Uint8Array> {
    const name = capture.path.slice(this.filesDir.length + 1);
    const prefix = 'quallens-heap-' + this.scope + '-';
    if (capture.path !== this.filesDir + '/' + name || !name.startsWith(prefix) ||
      !/^[0-9]+\.heapsnapshot$/.test(name.slice(prefix.length))) {
      throw new Error('HEAP_PATH_SCOPE');
    }
    const stat = await fileIo.lstat(capture.path);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 8388608) { throw new Error('HEAP_FILE_LIMIT'); }
    const file = await fileIo.open(capture.path, fileIo.OpenMode.READ_ONLY);
    try {
      const buffer = new ArrayBuffer(stat.size);
      const length = await fileIo.read(file.fd, buffer);
      if (length !== stat.size) { throw new Error('HEAP_SHORT_READ'); }
      return new Uint8Array(buffer);
    } finally { await fileIo.close(file); }
  }
  async open(bytes: Uint8Array): Promise<ImportedIssue> { return this.archive.open(bytes); }
  async openLast(): Promise<ImportedIssue> { return this.open(await this.files.readBytes('last-issue.zip')); }
  async writeText(kind: string, content: string): Promise<string> {
    if (!['logs', 'network', 'device', 'backup', 'mock', 'performance'].includes(kind)) { throw new Error('EXPORT_KIND'); }
    const suffix = kind === 'network' ? '.har' : kind === 'mock' || kind === 'performance' ? '.json' : '.txt';
    const name = 'last-' + kind + suffix;
    await this.files.write(name, content);
    return this.files.path(name);
  }
}
