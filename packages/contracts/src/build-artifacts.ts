import fs from 'node:fs/promises';
import { constants, type BigIntStats } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';

export type BuildArtifactKind = 'hap' | 'har' | 'hsp';
export interface BuildArtifactTarget { module: string; directory: string; target: string; kind: BuildArtifactKind }
export interface BuildArtifactFile extends BuildArtifactTarget { path: string; bytes: number; hash: string }
export interface BuildArtifactSnapshot { files: BuildArtifactFile[]; gaps: string[]; complete: boolean }
export interface BuildArtifactIdentity { projectId: string; planIdentity: string; product: string;
  mode: 'debug' | 'release'; toolchainIdentity: string }
export interface BuildArtifactReceipt extends BuildArtifactIdentity {
  schema: 'quallens.build-artifacts/1';
  artifacts: (BuildArtifactFile & { state: 'current' | 'historical' })[];
  gaps: string[];
}
const MAX_FILES = 128, MAX_FILE_BYTES = 128 * 1024 * 1024, MAX_TOTAL_BYTES = 512 * 1024 * 1024;
const name = (s: string) => /^[\w.-]{1,128}$/.test(s) && s !== '.' && s !== '..';
const stamp = (s: BigIntStats) => [s.dev, s.ino, s.size, s.ctimeNs, s.mtimeNs].join(':');

export function buildArtifactTargets(modules: { name: string; path: string; type: string;
  targets: { name: string; products: string[] }[] }[], product: string): BuildArtifactTarget[] {
  return modules.flatMap(m => {
    const kind = ['entry', 'feature'].includes(m.type) ? 'hap' :
      ['shared', 'hsp'].includes(m.type) ? 'hsp' : m.type === 'har' ? 'har' : null;
    return kind ? (m.targets.length ? m.targets.filter(t => t.products.includes(product)).map(t => t.name) : ['default'])
      .map(target => ({ module: m.name, directory: m.path, target, kind })) : [];
  });
}

/** 仅枚举已选 target 的官方输出目录和 HAP app 子目录。只读，不跟随链接或递归整个 build。 */
export async function collectBuildArtifacts(projectRoot: string, product: string, targets: BuildArtifactTarget[],
  signal?: AbortSignal): Promise<BuildArtifactSnapshot> {
  const root = await fs.realpath(projectRoot), files: BuildArtifactFile[] = [], gaps: string[] = [];
  let complete = true, entriesLeft = 1024, bytesLeft = MAX_TOTAL_BYTES;
  const check = async (relative: string) => {
    let current = root;
    for (const part of relative.split('/')) {
      current = path.join(current, part);
      const stat = await fs.lstat(current);
      if (stat.isSymbolicLink() || !stat.isDirectory()) throw Error('BUILD_ARTIFACT_DIRECTORY');
    }
    if (await fs.realpath(current) !== current) throw Error('BUILD_ARTIFACT_DIRECTORY');
    return current;
  };
  if (!name(product) || targets.length > MAX_FILES) return { files, gaps: ['产品或 target 枚举超出受支持范围'], complete: false };
  const seen = new Set<string>();
  for (const target of targets) {
    signal?.throwIfAborted();
    if (!name(target.target) || !name(target.module) || !target.directory.split('/').every(name) ||
      !['hap', 'har', 'hsp'].includes(target.kind)) {
      complete = false; gaps.push('模块输出身份无效'); continue;
    }
    const base = `${target.directory}/build/${product}/outputs/${target.target}`;
    for (const folder of target.kind === 'hap' ? [base, base + '/app'] : [base]) {
      try {
        const directory = await check(folder);
        const handle = await fs.opendir(directory);
        for await (const entry of handle) {
          signal?.throwIfAborted();
          if (--entriesLeft < 0 || files.length >= MAX_FILES) {
            complete = false; gaps.push('目录枚举达到工件预算'); return { files, gaps, complete };
          }
          if (!entry.name.endsWith('.' + target.kind) || !name(entry.name)) continue;
          const relative = folder + '/' + entry.name;
          if (seen.has(relative)) continue;
          seen.add(relative);
          try {
            const file = path.join(directory, entry.name);
            if (!entry.isFile() || await fs.realpath(file) !== file) throw Error('BUILD_ARTIFACT_FILE');
            const before = await fs.lstat(file, { bigint: true });
            const bytes = Number(before.size);
            if (!before.isFile() || bytes <= 0 || bytes > MAX_FILE_BYTES || bytes > bytesLeft) throw Error('BUILD_ARTIFACT_SIZE');
            bytesLeft -= bytes;
            const open = await fs.open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
            try {
              if (stamp(before) !== stamp(await open.stat({ bigint: true }))) throw Error('BUILD_ARTIFACT_CHANGED');
              const hash = createHash('sha256'); let length = 0;
              const buffer = Buffer.allocUnsafe(Math.min(64 * 1024, bytes));
              while (length < bytes) {
                signal?.throwIfAborted();
                const { bytesRead } = await open.read(buffer, 0, Math.min(buffer.length, bytes - length), length);
                if (!bytesRead) throw Error('BUILD_ARTIFACT_CHANGED');
                length += bytesRead; hash.update(buffer.subarray(0, bytesRead));
              }
              if (stamp(before) !== stamp(await fs.lstat(file, { bigint: true })) || await fs.realpath(file) !== file)
                throw Error('BUILD_ARTIFACT_CHANGED');
              files.push({ ...target, path: relative, bytes, hash: hash.digest('hex') });
            } finally { await open.close(); }
          } catch {
            signal?.throwIfAborted();
            complete = false; gaps.push(`${relative}：文件不可核验、发生变化或超出读取预算`);
          }
        }
      } catch (error) {
        signal?.throwIfAborted();
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue;
        complete = false; gaps.push(`${folder}：无法安全读取输出目录`);
      }
    }
  }
  files.sort((a, b) => a.path.localeCompare(b.path));
  return { files, gaps, complete };
}

export function bindBuildArtifacts(identity: BuildArtifactIdentity, before: BuildArtifactSnapshot, after: BuildArtifactSnapshot,
  succeeded: boolean): BuildArtifactReceipt {
  const previous = new Map(before.files.map(file => [file.path, file.hash]));
  return { ...identity, schema: 'quallens.build-artifacts/1',
    artifacts: after.files.map(file => ({ ...file,
      state: succeeded && before.complete && after.complete && previous.get(file.path) !== file.hash ? 'current' : 'historical' })),
    gaps: [...new Set([...before.gaps, ...after.gaps])] };
}
