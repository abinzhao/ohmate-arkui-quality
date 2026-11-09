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
    const source = await fileIo.open(path, fileIo.OpenMode.READ_ONLY);
    try {
      const stat = await fileIo.stat(source.fd);
      if (!stat.isFile() || stat.size > maximum) {
        throw new Error('导出文件超过' + maximum / 1048576 + 'MiB');
      }
      const name = path.slice(path.lastIndexOf('/') + 1), dot = name.lastIndexOf('.');
      const exportName = dot > 0 ? name.slice(0, dot) + '-' + Date.now() + name.slice(dot) : name + '-' + Date.now();
      const selected = await new picker.DocumentViewPicker(this.context).save({
        newFileNames: [exportName]
      });
      if (!selected.length) { return false; }
      const target = await fileIo.open(selected[0], fileIo.OpenMode.WRITE_ONLY | fileIo.OpenMode.TRUNC);
      try {
        let remaining = stat.size;
        while (remaining > 0) {
          const buffer = new ArrayBuffer(Math.min(65536, remaining));
          const count = await fileIo.read(source.fd, buffer);
          if (count <= 0) { throw new Error('导出源文件读取不完整'); }
          let written = 0;
          while (written < count) {
            const n = await fileIo.write(target.fd, buffer.slice(written, count));
            if (n <= 0) { throw new Error('导出写入不完整'); }
            written += n;
          }
          remaining -= count;
        }
        await fileIo.fsync(target.fd);
      } finally { await fileIo.close(target); }
      return true;
    } finally { await fileIo.close(source); }
  }
}
