import { common } from '@kit.AbilityKit';
import { fileIo } from '@kit.CoreFileKit';
import lazy { picker } from '@kit.CoreFileKit';
import { util } from '@kit.ArkTS';
import { validId } from './RuntimeTypes';

/** User-selected URIs only; archives remain bounded and are never extracted to disk. */
export class PanelFiles {
  private context: common.UIAbilityContext;
  constructor(context: common.UIAbilityContext) { this.context = context; }
  async readIssue(): Promise<Uint8Array | undefined> {
    const paths = await new picker.DocumentViewPicker(this.context).select({
      maxSelectNumber: 1, fileSuffixFilters: ['QualLens 问题包|.zip']
    });
    if (!paths.length) { return undefined; }
    const file = await fileIo.open(paths[0], fileIo.OpenMode.READ_ONLY);
    try {
      const stat = await fileIo.stat(file.fd);
      if (!stat.isFile() || stat.size < 22 || stat.size > 16777216) { throw new Error('问题包大小须为22B–16MiB'); }
      const bytes = new Uint8Array(stat.size);
      let offset = 0;
      while (offset < bytes.length) {
        const buffer = new ArrayBuffer(Math.min(65536, bytes.length - offset));
        const count = await fileIo.read(file.fd, buffer);
        if (count <= 0) { throw new Error('问题包读取不完整'); }
        bytes.set(new Uint8Array(buffer, 0, count), offset); offset += count;
      }
      return bytes;
    } finally { await fileIo.close(file); }
  }
  async save(path: string): Promise<boolean> {
    return this.saveBounded(path, 16777216);
  }
  /** 导入用户选定的 JSON 文本（Mock 规则等）；上限 256KiB，不执行内容。 */
  async readTextFile(suffixFilters: string[]): Promise<string | undefined> {
    const paths = await new picker.DocumentViewPicker(this.context).select({
      maxSelectNumber: 1, fileSuffixFilters: suffixFilters
    });
    if (!paths.length) { return undefined; }
    const file = await fileIo.open(paths[0], fileIo.OpenMode.READ_ONLY);
    try {
      const stat = await fileIo.stat(file.fd);
      if (!stat.isFile() || stat.size < 2 || stat.size > 262144) { throw new Error('文件大小须为2B–256KiB'); }
      const bytes = new Uint8Array(stat.size);
      let offset = 0;
      while (offset < bytes.length) {
        const buffer = new ArrayBuffer(Math.min(65536, bytes.length - offset));
        const count = await fileIo.read(file.fd, buffer);
        if (count <= 0) { throw new Error('文件读取不完整'); }
        bytes.set(new Uint8Array(buffer, 0, count), offset); offset += count;
      }
      return util.TextDecoder.create('utf-8', { fatal: false }).decodeToString(bytes);
    } finally { await fileIo.close(file); }
  }
  /** 导入用户选定的 HAR 文本；只读大小上限 8MiB，不落盘解压、不执行内容。 */
  async readHar(): Promise<string | undefined> {
    const paths = await new picker.DocumentViewPicker(this.context).select({
      maxSelectNumber: 1, fileSuffixFilters: ['HAR 抓包|.har']
    });
    if (!paths.length) { return undefined; }
    const file = await fileIo.open(paths[0], fileIo.OpenMode.READ_ONLY);
    try {
      const stat = await fileIo.stat(file.fd);
      if (!stat.isFile() || stat.size < 2 || stat.size > 8388608) { throw new Error('HAR 大小须为2B–8MiB'); }
      const bytes = new Uint8Array(stat.size);
      let offset = 0;
      while (offset < bytes.length) {
        const buffer = new ArrayBuffer(Math.min(65536, bytes.length - offset));
        const count = await fileIo.read(file.fd, buffer);
        if (count <= 0) { throw new Error('HAR 读取不完整'); }
        bytes.set(new Uint8Array(buffer, 0, count), offset); offset += count;
      }
      return util.TextDecoder.create('utf-8', { fatal: false }).decodeToString(bytes);
    } finally { await fileIo.close(file); }
  }
  async saveRawHeap(path: string, scope: string, confirmed: boolean): Promise<boolean> {
    if (!confirmed) { throw new Error('RAW_HEAP_EXPORT_CONFIRMATION_REQUIRED'); }
    const filesDir = this.context.getApplicationContext().filesDir;
    const prefix = filesDir + '/quallens-heap-' + scope + '-';
    if (!validId(scope) || !path.startsWith(prefix) ||
      !new RegExp('^[0-9]+\\.heapsnapshot$').test(path.slice(prefix.length))) {
      throw new Error('HEAP_PATH_SCOPE');
    }
    const stat = await fileIo.lstat(path);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size <= 0 || stat.size > 33554432) {
      throw new Error('HEAP_FILE_LIMIT_OR_TYPE');
    }
    return this.saveBounded(path, 33554432);
  }
  private async saveBounded(path: string, maximum: number): Promise<boolean> {
    // Called only with an IssueExport-owned path, never an imported attachment name.
    const entry = await fileIo.lstat(path);
    if (!entry.isFile() || entry.isSymbolicLink() || entry.size < 0 || entry.size > maximum) {
      throw new Error('EXPORT_SOURCE_INVALID：沙箱原件不可用，请重新生成');
    }
    const source = await fileIo.open(path, fileIo.OpenMode.READ_ONLY);
    try {
      const stat = await fileIo.stat(source.fd);
      if (!stat.isFile() || stat.ino !== entry.ino || stat.size !== entry.size ||
        stat.mtime !== entry.mtime || stat.ctime !== entry.ctime) {
        throw new Error('EXPORT_SOURCE_CHANGED：沙箱原件已变化，请重新生成');
      }
      const name = path.slice(path.lastIndexOf('/') + 1), dot = name.lastIndexOf('.');
      const exportName = dot > 0 ? name.slice(0, dot) + '-' + Date.now() + name.slice(dot) : name + '-' + Date.now();
      const selected = await new picker.DocumentViewPicker(this.context).save({
        newFileNames: [exportName]
      });
      if (!selected.length) { return false; }
      const ready = await fileIo.stat(source.fd);
      if (ready.size !== stat.size || ready.mtime !== stat.mtime || ready.ctime !== stat.ctime) {
        throw new Error('EXPORT_SOURCE_CHANGED：沙箱原件已变化，请重新生成');
      }
      // Picker grants access to this URI only. A sibling file or rename is not authorized.
      let target: fileIo.File;
      try { target = await fileIo.open(selected[0], fileIo.OpenMode.WRITE_ONLY); }
      catch (_) { throw new Error('EXPORT_TARGET_UNAVAILABLE：无法打开目标，原件已保留，请另选位置重试'); }
      let writeStarted: boolean = false;
      try {
        try {
          const destination = await fileIo.stat(target.fd);
          if (!destination.isFile() || destination.size !== 0) {
            throw new Error('EXPORT_TARGET_NOT_EMPTY：目标不是空文件，原件已保留，请使用新文件名重试');
          }
          let remaining = stat.size;
          while (remaining > 0) {
            const buffer = new ArrayBuffer(Math.min(65536, remaining));
            const count = await fileIo.read(source.fd, buffer);
            if (!Number.isInteger(count) || count <= 0 || count > buffer.byteLength) {
              throw new Error('EXPORT_SOURCE_SHORT_READ：原件读取不完整，请重新生成');
            }
            let written = 0;
            while (written < count) {
              writeStarted = true;
              const n = await fileIo.write(target.fd, buffer.slice(written, count));
              if (!Number.isInteger(n) || n <= 0 || n > count - written) { throw new Error('EXPORT_SHORT_WRITE'); }
              written += n;
            }
            remaining -= count;
          }
          await fileIo.fsync(target.fd);
          const finished = await fileIo.stat(source.fd);
          if ((await fileIo.stat(target.fd)).size !== stat.size || finished.size !== stat.size ||
            finished.mtime !== stat.mtime || finished.ctime !== stat.ctime) {
            throw new Error('EXPORT_VERIFY');
          }
        } finally {
          await fileIo.close(target);
        }
      } catch (error) {
        if (writeStarted) {
          throw new Error('EXPORT_TARGET_INCOMPLETE：目标可能是不完整文件。原件已保留，请选新文件名重试');
        }
        throw new Error(error instanceof Error ? error.message :
          'EXPORT_TARGET_UNAVAILABLE：无法验证目标，原件已保留，请另选位置重试');
      }
      return true;
    } finally { await fileIo.close(source); }
  }
}
