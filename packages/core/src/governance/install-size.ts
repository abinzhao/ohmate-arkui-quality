import fs from 'node:fs/promises';
import { constants, type BigIntStats } from 'node:fs';
import path from 'node:path';
import JSON5 from 'json5';
import { stableHash } from '@quallens/contracts';

export interface InstalledReference {
  file: string; name: string; scope: string; specifier: string; lockedVersion?: string; lockOwner?: string;
}
type State = 'measured' | 'identity-unknown' | 'not-installed' | 'missing-directory' | 'outside-project' |
  'identity-mismatch' | 'denied' | 'unsupported-entry' | 'budget' | 'changed' | 'local-source';
const MAX_REFERENCES = 512, MAX_FILES = 20_000, MAX_DEPTH = 24;
const packageName = /^(?:@[\w-]+\/)?[\w][\w.-]{0,127}$/;
const stamp = (s: BigIntStats) => [s.dev, s.ino, s.size, s.mtimeNs, s.ctimeNs].join(':');

/** 只读取安装清单及文件元数据，不扫描全机缓存、不读取包源码或计算设备占用。 */
export async function measureInstallations(projectRoot: string | undefined, refs: InstalledReference[], signal?: AbortSignal) {
  const root = projectRoot && await fs.realpath(projectRoot);
  const inside = (value: string) => root !== undefined && value.startsWith(root + path.sep);
  const relative = (value: string) => path.relative(root!, value).split(path.sep).join('/');
  const errorState = (error: unknown, fallback: State): State => {
    const code = (error as NodeJS.ErrnoException)?.code;
    return code === 'EACCES' || code === 'EPERM' ? 'denied' : code === 'ELOOP' ? 'unsupported-entry' : fallback;
  };
  const visits = new Map<string, Map<string, { bytes: number; stamp: string }>>();
  const unique = new Map<string, { bytes: number; stamp: string }>();
  let visitsLeft = MAX_FILES, dedupLimited = false;
  type Row = InstalledReference & { state: State; bytes: number | null; directory?: string; installId?: string };
  const references: Row[] = [];
  for (const ref of refs.slice(0, MAX_REFERENCES)) {
    signal?.throwIfAborted();
    const owner = path.posix.dirname(ref.file);
    const out: Row = { ...ref, state: 'identity-unknown', bytes: null };
    references.push(out);
    if (ref.specifier.startsWith('file:')) { out.state = 'local-source'; continue; }
    if (!root || !ref.lockedVersion || !packageName.test(ref.name) || ref.name.length > 192) continue;
    const install = path.join(root, owner, 'oh_modules');
    const central = ref.lockOwner === '.' && owner !== '.' ? path.join(root, 'oh_modules') : install;
    let linked: string | undefined, directory: string | undefined;
    let state: State = 'not-installed';
    for (const location of new Set([install, central])) {
      try {
        const actual = await fs.realpath(location);
        if (!inside(actual) || actual !== location) { state = 'outside-project'; break; }
        state = 'missing-directory';
        const candidate = path.join(location, ref.name);
        const candidateStat = await fs.lstat(candidate);
        const target = await fs.realpath(candidate).catch(async error => {
          // macOS 的 /var 和 /private/var 可指向同一物理工程；以真实路径判定。
          if (candidateStat.isSymbolicLink() && (error as NodeJS.ErrnoException).code === 'ENOENT' &&
            !inside(path.resolve(path.dirname(candidate), await fs.readlink(candidate)))) state = 'outside-project';
          throw error;
        });
        if (!inside(target)) { state = 'outside-project'; break; }
        if (!relative(target).split('/').includes('oh_modules')) { state = 'identity-mismatch'; break; }
        linked = candidate; directory = target; break;
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (state === 'outside-project') break;
        if (code !== 'ENOENT') { state = errorState(error, 'unsupported-entry'); break; }
      }
    }
    if (!linked || !directory) { out.state = state; continue; }
    out.directory = relative(directory);
    try {
      const manifest = path.join(directory, 'oh-package.json5');
      if (await fs.realpath(directory) !== directory) { out.state = 'changed'; continue; }
      const handle = await fs.open(manifest, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      try {
        const s = await handle.stat({ bigint: true });
        if (!s.isFile() || s.size > 256n * 1024n) { out.state = 'identity-mismatch'; continue; }
        const data = Buffer.alloc(Number(s.size) + 1);
        const { bytesRead } = await handle.read(data, 0, data.length, 0);
        if (BigInt(bytesRead) !== s.size || stamp(await handle.stat({ bigint: true })) !== stamp(s)) {
          out.state = 'changed'; continue;
        }
        const pkg = JSON5.parse(data.subarray(0, bytesRead).toString('utf8'));
        if (pkg?.name !== ref.name || pkg?.version !== ref.lockedVersion) { out.state = 'identity-mismatch'; continue; }
      } finally { await handle.close(); }
      let measured = visits.get(directory);
      if (!measured) {
        const entries = new Map<string, { bytes: number; stamp: string }>();
        const observed = new Map<string, string>();
        const walk = async (current: string, depth: number): Promise<State | undefined> => {
          signal?.throwIfAborted();
          if (--visitsLeft < 0 || depth > MAX_DEPTH) return 'budget';
          const s = await fs.lstat(current, { bigint: true });
          if (s.isSymbolicLink() || await fs.realpath(current) !== current) return 'unsupported-entry';
          observed.set(current, stamp(s));
          if (s.isDirectory()) {
            const dir = await fs.opendir(current);
            for await (const entry of dir) {
              const gap = await walk(path.join(current, entry.name), depth + 1);
              if (gap) return gap;
            }
          } else {
            if (!s.isFile() || s.size > 2n ** 50n) return 'unsupported-entry';
            const id = s.ino > 0n ? 'inode:' + s.dev + ':' + s.ino : 'path:' + current;
            if (s.ino === 0n && s.nlink > 1n) dedupLimited = true;
            const value = { bytes: Number(s.size), stamp: stamp(s) };
            if (entries.has(id) && entries.get(id)?.stamp !== value.stamp) return 'changed';
            entries.set(id, value);
          }
        };
        const gap = await walk(directory, 0);
        if (gap) { out.state = gap; continue; }
        for (const [file, before] of observed) {
          signal?.throwIfAborted();
          if (before !== stamp(await fs.lstat(file, { bigint: true }))) { state = 'changed'; break; }
        }
        if (state === 'changed') { out.state = state; continue; }
        measured = entries;
      }
      if (await fs.realpath(linked) !== directory ||
        [...measured].some(([id, item]) => unique.has(id) && unique.get(id)?.stamp !== item.stamp)) {
        out.state = 'changed'; continue;
      }
      const bytes = [...measured.values()].reduce((sum, item) => sum + item.bytes, 0);
      if (!Number.isSafeInteger(bytes)) { out.state = 'budget'; continue; }
      visits.set(directory, measured);
      out.state = 'measured'; out.bytes = bytes;
      out.installId = stableHash([out.directory, ref.name, ref.lockedVersion]).slice(0, 24);
      for (const [id, value] of measured) unique.set(id, value);
    } catch (error) {
      signal?.throwIfAborted();
      out.state = errorState(error, 'changed');
    }
  }
  const total = [...unique.values()].reduce((sum, item) => sum + item.bytes, 0);
  return { metric: 'logical-file-bytes' as const, uniqueMeasuredBytes: unique.size && Number.isSafeInteger(total) ? total : null,
    measuredFiles: unique.size, dedupLimited, omittedReferences: Math.max(0, refs.length - references.length), references };
}
