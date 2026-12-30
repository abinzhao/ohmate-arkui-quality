import { SessionRecord, validateSession } from './SessionJournal';
import { KIT_VERSION } from './DebugKit';
import { redact } from './EventStore';
import { validId } from './RuntimeTypes';

export interface ArchiveCodec {
  encode(text: string): Uint8Array;
  decode(bytes: Uint8Array): string;
  digest(bytes: Uint8Array): Promise<string>;
  compress(bytes: Uint8Array): Promise<Uint8Array>;
  decompress(bytes: Uint8Array, expectedSize: number): Promise<Uint8Array>;
}
export interface IssueFile { name: string; data: Uint8Array }
export interface AttachmentEntry { name: string; bytes: number; sha256: string }
export class IssueManifest {
  schemaVersion: number = 1;
  kitVersion: string = KIT_VERSION;
  id: string = '';
  session: string = '';
  bundle: string = '';
  build: string = '';
  scope: string = 'single-hap';
  redaction: string = 'quallens-v1; raw heap attachments require explicit confirmation';
  attachments: AttachmentEntry[] = [];
  missing: string[] = [];
}
export interface ImportedIssue { manifest: IssueManifest; session: SessionRecord; files: IssueFile[]; faultText: string }
interface IssueCrashSnapshot {
  id: string; session: string; bundle: string; build: string; type: string; stack: string;
  timestamp: number; receivedAt: number; lastFlushedAt: number; missing: string[];
}
interface ZipEntry {
  name: string; data: Uint8Array; packed: Uint8Array; crc: number; offset: number;
}
const MAX_ZIP: number = 16777216;
const MAX_FILE: number = 8388608;
const MAX_TOTAL: number = 33554432;
const CRC_TABLE: number[] = [];
for (let value = 0; value < 256; value++) {
  let crc = value;
  for (let bit = 0; bit < 8; bit++) { crc = crc & 1 ? 0xEDB88320 ^ (crc >>> 1) : crc >>> 1; }
  CRC_TABLE.push(crc >>> 0);
}
function crc32(bytes: Uint8Array): number {
  let crc = 0xFFFFFFFF;
  for (let i = 0; i < bytes.length; i++) { crc = CRC_TABLE[(crc ^ bytes[i]) & 255] ^ (crc >>> 8); }
  return (crc ^ 0xFFFFFFFF) >>> 0;
}
function safeName(name: string): void {
  if (typeof name !== 'string' || !/^[a-zA-Z][a-zA-Z0-9_-]{0,80}\.(json|txt|har|heapsnapshot)$/.test(name)) {
    throw new Error('ARCHIVE_PATH');
  }
}
function exactFields(value: Object, fields: string[]): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) { return false; }
  const keys = Object.keys(value);
  return keys.length === fields.length && keys.every((key: string) => fields.includes(key));
}
function boundedText(value: string, limit: number): boolean {
  return typeof value === 'string' && value.length <= limit && !value.includes('\0');
}
function join(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum: number, part: Uint8Array) => sum + part.length, 0);
  if (total > MAX_ZIP) { throw new Error('ARCHIVE_LIMIT'); }
  const result = new Uint8Array(total);
  let offset = 0;
  parts.forEach((part: Uint8Array) => { result.set(part, offset); offset += part.length; });
  return result;
}

/** ZIP32/deflate, leaf files only. Import never extracts to disk or invokes a runtime action. */
export class IssueArchive {
  private codec: ArchiveCodec;
  constructor(codec: ArchiveCodec) { this.codec = codec; }
  async createFaultlog(bundle: string, stack: string, missing: string[]): Promise<Uint8Array> {
    if (!boundedText(bundle, 256) || !bundle || !boundedText(stack, 2097152) || !stack.trim()) {
      throw new Error('ISSUE_FAULTLOG_SCOPE');
    }
    const manifest = new IssueManifest();
    manifest.id = 'issue-' + Date.now(); manifest.bundle = bundle;
    manifest.scope = 'device-faultlog';
    manifest.missing = missing.slice(0, 64).map((item: string) => redact(item).slice(0, 512));
    const fault: IssueFile = { name: 'faultlog.txt', data: this.codec.encode(redact(stack)) };
    if (!fault.data.length || fault.data.length > 2097152) { throw new Error('ISSUE_FAULTLOG_SCOPE'); }
    manifest.attachments.push({ name: fault.name, bytes: fault.data.length, sha256: await this.codec.digest(fault.data) });
    return this.pack([{ name: 'manifest.json', data: this.codec.encode(JSON.stringify(manifest)) }, fault]);
  }
  async create(session: SessionRecord, attachments: IssueFile[], missing: string[]): Promise<Uint8Array> {
    const files: IssueFile[] = [{ name: 'session.json', data: this.codec.encode(JSON.stringify(session)) }];
    if (attachments.length > 30) { throw new Error('ARCHIVE_LIMIT'); }
    const names: Set<string> = new Set(['manifest.json', 'session.json']);
    attachments.forEach((item: IssueFile) => {
      safeName(item.name);
      if (names.has(item.name)) { throw new Error('ARCHIVE_DUPLICATE'); }
      names.add(item.name); files.push({ name: item.name, data: item.data.slice() });
    });
    validateSession(this.codec.decode(files[0].data));
    const manifest = new IssueManifest();
    manifest.id = 'issue-' + Date.now(); manifest.session = session.identity.session;
    manifest.bundle = session.identity.bundle; manifest.build = session.identity.build;
    manifest.missing = missing.slice(0, 64).map((item: string) => redact(item).slice(0, 512));
    let total = 0;
    for (const file of files) {
      total += file.data.length;
      if (file.data.length > MAX_FILE || total > MAX_TOTAL) { throw new Error('ARCHIVE_LIMIT'); }
      manifest.attachments.push({ name: file.name, bytes: file.data.length, sha256: await this.codec.digest(file.data) });
    }
    files.unshift({ name: 'manifest.json', data: this.codec.encode(JSON.stringify(manifest)) });
    return this.pack(files);
  }
  private async pack(files: IssueFile[]): Promise<Uint8Array> {
    const entries: ZipEntry[] = [], local: Uint8Array[] = [], central: Uint8Array[] = [];
    let offset = 0;
    for (const file of files) {
      const name = this.codec.encode(file.name), packed = await this.codec.compress(file.data), crc = crc32(file.data);
      const header = new Uint8Array(30 + name.length), view = new DataView(header.buffer);
      view.setUint32(0, 0x04034B50, true); view.setUint16(4, 20, true); view.setUint16(6, 0x800, true);
      view.setUint16(8, 8, true); view.setUint32(14, crc, true);
      view.setUint32(18, packed.length, true); view.setUint32(22, file.data.length, true);
      view.setUint16(26, name.length, true); header.set(name, 30);
      entries.push({ name: file.name, data: file.data, packed: packed, crc: crc, offset: offset });
      local.push(header, packed); offset += header.length + packed.length;
      if (offset > MAX_ZIP) { throw new Error('ARCHIVE_LIMIT'); }
    }
    for (const entry of entries) {
      const name = this.codec.encode(entry.name), header = new Uint8Array(46 + name.length);
      const view = new DataView(header.buffer);
      view.setUint32(0, 0x02014B50, true); view.setUint16(4, 20, true); view.setUint16(6, 20, true);
      view.setUint16(8, 0x800, true); view.setUint16(10, 8, true); view.setUint32(16, entry.crc, true);
      view.setUint32(20, entry.packed.length, true); view.setUint32(24, entry.data.length, true);
      view.setUint16(28, name.length, true); view.setUint32(42, entry.offset, true); header.set(name, 46);
      central.push(header);
    }
    const end = new Uint8Array(22), endView = new DataView(end.buffer);
    endView.setUint32(0, 0x06054B50, true); endView.setUint16(8, entries.length, true);
    endView.setUint16(10, entries.length, true);
    endView.setUint32(12, central.reduce((sum: number, bytes: Uint8Array) => sum + bytes.length, 0), true);
    endView.setUint32(16, offset, true);
    return join(local.concat(central).concat([end]));
  }
  async open(input: Uint8Array): Promise<ImportedIssue> {
    if (input.length > MAX_ZIP) { throw new Error('ARCHIVE_LIMIT'); }
    if (input.length < 22) { throw new Error('ZIP_END'); }
    const data = input.slice(), view = new DataView(data.buffer), end = data.length - 22;
    if (view.getUint32(end, true) !== 0x06054B50 || view.getUint16(end + 4, true) !== 0 ||
      view.getUint16(end + 6, true) !== 0 || view.getUint16(end + 20, true) !== 0) { throw new Error('ZIP_END'); }
    const count = view.getUint16(end + 10, true), start = view.getUint32(end + 16, true);
    if (count < 2 || count > 32 || count !== view.getUint16(end + 8, true) ||
      start + view.getUint32(end + 12, true) !== end) { throw new Error('ZIP_DIRECTORY'); }
    let cursor = start, localEnd = 0, total = 0;
    const entries: ZipEntry[] = [], names: Set<string> = new Set();
    for (let i = 0; i < count; i++) {
      if (cursor + 46 > end || view.getUint32(cursor, true) !== 0x02014B50) { throw new Error('ZIP_ENTRY'); }
      const flags = view.getUint16(cursor + 8, true), method = view.getUint16(cursor + 10, true);
      const packedSize = view.getUint32(cursor + 20, true), size = view.getUint32(cursor + 24, true);
      const nameSize = view.getUint16(cursor + 28, true), offset = view.getUint32(cursor + 42, true);
      if (flags !== 0x800 || method !== 8 || size > MAX_FILE || packedSize > MAX_ZIP ||
        view.getUint16(cursor + 30, true) !== 0 || view.getUint16(cursor + 32, true) !== 0 ||
        view.getUint16(cursor + 34, true) !== 0 || view.getUint32(cursor + 38, true) !== 0 ||
        cursor + 46 + nameSize > end || offset !== localEnd || offset + 30 + nameSize + packedSize > start) {
        throw new Error('ZIP_UNSUPPORTED_OR_LIMIT');
      }
      const name = this.codec.decode(data.slice(cursor + 46, cursor + 46 + nameSize));
      safeName(name);
      if (names.has(name)) { throw new Error('ZIP_DUPLICATE'); } names.add(name);
      const crc = view.getUint32(cursor + 16, true);
      if (view.getUint32(offset, true) !== 0x04034B50 || view.getUint16(offset + 6, true) !== flags ||
        view.getUint16(offset + 8, true) !== method || view.getUint32(offset + 14, true) !== crc ||
        view.getUint32(offset + 18, true) !== packedSize || view.getUint32(offset + 22, true) !== size ||
        view.getUint16(offset + 26, true) !== nameSize || view.getUint16(offset + 28, true) !== 0 ||
        this.codec.decode(data.slice(offset + 30, offset + 30 + nameSize)) !== name) { throw new Error('ZIP_LOCAL'); }
      total += size; if (total > MAX_TOTAL) { throw new Error('ARCHIVE_LIMIT'); }
      // Keep metadata until all central/local bounds are validated; no expansion happens during this pass.
      entries.push({ name: name, data: new Uint8Array(0),
        packed: data.slice(offset + 30 + nameSize, offset + 30 + nameSize + packedSize), crc: crc, offset: size });
      localEnd = offset + 30 + nameSize + packedSize; cursor += 46 + nameSize;
    }
    if (cursor !== end || localEnd !== start) { throw new Error('ZIP_LAYOUT'); }
    const files: IssueFile[] = [];
    for (const entry of entries) {
      const decoded = await this.codec.decompress(entry.packed, entry.offset);
      if (decoded.length !== entry.offset || crc32(decoded) !== entry.crc) { throw new Error('ZIP_CRC_OR_SIZE'); }
      files.push({ name: entry.name, data: decoded });
    }
    const manifestFile = files.find((file: IssueFile) => file.name === 'manifest.json');
    if (!manifestFile || manifestFile.data.length > 65536) { throw new Error('MANIFEST_MISSING'); }
    const manifest = JSON.parse(this.codec.decode(manifestFile.data)) as IssueManifest;
    const faultOnly = manifest?.scope === 'device-faultlog';
    if (!exactFields(manifest, ['schemaVersion', 'kitVersion', 'id', 'session', 'bundle', 'build', 'scope',
      'redaction', 'attachments', 'missing']) || manifest.schemaVersion !== 1 ||
      (!faultOnly && manifest.scope !== 'single-hap') || !validId(manifest.id) ||
      (faultOnly ? manifest.session !== '' : !validId(manifest.session)) ||
      !boundedText(manifest.kitVersion, 64) || !boundedText(manifest.bundle, 256) ||
      !boundedText(manifest.build, 256) || !boundedText(manifest.redaction, 512) ||
      !Array.isArray(manifest.attachments) ||
      manifest.attachments.length !== files.length - 1 || !Array.isArray(manifest.missing) ||
      manifest.missing.length > 64 || manifest.missing.some((value: string) => !boundedText(value, 4096))) {
      throw new Error('MANIFEST_SCHEMA');
    }
    const checked: Set<string> = new Set(['manifest.json']);
    for (const attachment of manifest.attachments) {
      if (!exactFields(attachment, ['name', 'bytes', 'sha256'])) { throw new Error('MANIFEST_SCHEMA'); }
      safeName(attachment.name);
      if (checked.has(attachment.name)) { throw new Error('MANIFEST_DUPLICATE'); } checked.add(attachment.name);
      const file = files.find((item: IssueFile) => item.name === attachment.name);
      if (!file || file.data.length !== attachment.bytes || await this.codec.digest(file.data) !== attachment.sha256) {
        throw new Error('ATTACHMENT_HASH');
      }
    }
    const attachments = files.filter((file: IssueFile) => file.name !== 'manifest.json');
    if (faultOnly) {
      const fault = attachments.find((file: IssueFile) => file.name === 'faultlog.txt');
      if (attachments.length !== 1 || !fault || !fault.data.length || fault.data.length > 2097152) {
        throw new Error('ISSUE_FAULTLOG_SCOPE');
      }
      const stack = this.codec.decode(fault.data);
      if (!boundedText(stack, 2097152)) { throw new Error('ISSUE_FAULTLOG_SCOPE'); }
      return { manifest: manifest, session: new SessionRecord(), files: attachments, faultText: redact(stack) };
    }
    const sessionFile = files.find((file: IssueFile) => file.name === 'session.json');
    if (!sessionFile) { throw new Error('SESSION_MISSING'); }
    const session = validateSession(this.codec.decode(sessionFile.data));
    if (session.identity.session !== manifest.session || session.identity.bundle !== manifest.bundle ||
      session.identity.build !== manifest.build) { throw new Error('MANIFEST_IDENTITY'); }
    const crashFile = attachments.find((file: IssueFile) => file.name === 'crashes.json');
    let faultText = '';
    if (crashFile) {
      if (crashFile.data.length > 2097152) { throw new Error('ISSUE_CRASH_SCHEMA'); }
      const crashes = JSON.parse(this.codec.decode(crashFile.data)) as IssueCrashSnapshot[];
      if (!Array.isArray(crashes) || crashes.length > 1) { throw new Error('ISSUE_CRASH_SCHEMA'); }
      if (crashes.length) {
        const crash = crashes[0];
        // Flush is observed when the callback arrives, which may be later than the fault.
        if (!crash || !validId(crash.id) || crash.session !== session.identity.session ||
          crash.bundle !== session.identity.bundle || crash.build !== session.identity.build ||
          !['JsError', 'NativeCrash', 'AppFreeze'].includes(crash.type) || !boundedText(crash.stack, 2097152) ||
          !Number.isSafeInteger(crash.timestamp) || crash.timestamp < session.identity.startedAt ||
          (session.closedAt > 0 && crash.timestamp > session.closedAt) ||
          !Number.isSafeInteger(crash.receivedAt) || crash.receivedAt < crash.timestamp ||
          !Number.isSafeInteger(crash.lastFlushedAt) || crash.lastFlushedAt < session.identity.startedAt ||
          crash.lastFlushedAt > session.flushedAt || crash.lastFlushedAt > crash.receivedAt) {
          throw new Error('ISSUE_CRASH_IDENTITY');
        }
        faultText = redact(crash.stack);
      }
    }
    return { manifest: manifest, session: session, files: attachments, faultText: faultText };
  }
}
