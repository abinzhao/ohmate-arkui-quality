import path from 'node:path';
import { contentHash, stableHash } from '@quallens/contracts';
import { redact } from '../crash.js';

export interface SymbolBuild {
  bundleName: string; versionName: string; versionCode: number; module: string;
  product: string; mode: string; buildId: string;
}
export interface SymbolIdentity {
  schema: 'quallens.symbols/1'; fault: SymbolBuild; symbols: SymbolBuild;
  logHash: string; mapHash: string; nameCacheHash?: string;
}
interface Position { file: string; line: number; column: number; name?: string }
interface Segment { column: number; original?: Position }
interface Mapping { key: string; file?: string; lines: Segment[][] }
const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function vlq(text: string): number[] {
  const values: number[] = [];
  let value = 0, shift = 0;
  for (const char of text) {
    const digit = alphabet.indexOf(char);
    if (digit < 0 || shift > 45) throw Error('SOURCEMAP_VLQ');
    value += (digit & 31) * 2 ** shift;
    if (digit & 32) shift += 5;
    else { values.push((value % 2 ? -1 : 1) * Math.floor(value / 2)); value = 0; shift = 0; }
  }
  if (shift) throw Error('SOURCEMAP_VLQ: 未结束的映射');
  return values;
}
/** Decode v3 mappings including unmapped segments. Columns are zero-based only inside the map. */
function decode(key: string, value: any): Mapping {
  if (!value || value.version !== 3 || !Array.isArray(value.sources) || !Array.isArray(value.names) ||
    value.sources.some((s: unknown) => typeof s !== 'string') || value.names.some((s: unknown) => typeof s !== 'string') ||
    typeof value.mappings !== 'string' || value.sections || value.sourceRoot !== undefined && typeof value.sourceRoot !== 'string')
    throw Error('SOURCEMAP_SCHEMA: 需要完整的 v3 mappings');
  let source = 0, originalLine = 0, originalColumn = 0, name = 0, count = 0;
  const lines = value.mappings.split(';').map((line: string) => {
    let column = 0;
    if (!line) return [];
    return line.split(',').map(segment => {
      if (++count > 2000000) throw Error('SOURCEMAP_LIMIT');
      const fields = vlq(segment);
      if (![1, 4, 5].includes(fields.length) || fields[0] < 0) throw Error('SOURCEMAP_SEGMENT');
      column += fields[0];
      if (!Number.isSafeInteger(column)) throw Error('SOURCEMAP_RANGE');
      if (fields.length === 1) return { column };
      source += fields[1]; originalLine += fields[2]; originalColumn += fields[3];
      if (fields.length === 5) name += fields[4];
      if (source < 0 || source >= value.sources.length || originalLine < 0 || originalColumn < 0 ||
        ![source, originalLine, originalColumn, name].every(Number.isSafeInteger) ||
        fields.length === 5 && (name < 0 || name >= value.names.length)) throw Error('SOURCEMAP_RANGE');
      const file = value.sourceRoot ? `${value.sourceRoot.replace(/\/$/, '')}/${value.sources[source]}` : value.sources[source];
      return { column, original: { file, line: originalLine + 1, column: originalColumn + 1,
        ...(fields.length === 5 ? { name: value.names[name] } : {}) } };
    });
  });
  return { key, file: value.file, lines };
}
function verifyIdentity(log: string, map: string, identity?: SymbolIdentity, names?: string): boolean {
  if (!identity) return false;
  const fields = ['bundleName', 'versionName', 'module', 'product', 'mode', 'buildId'] as const;
  const valid = (build: SymbolBuild) => build && fields.every(k => typeof build[k] === 'string' &&
    build[k].length > 0 && build[k].length < 512) && Number.isSafeInteger(build.versionCode) && build.versionCode >= 0;
  if (identity.schema !== 'quallens.symbols/1' || !valid(identity.fault) || !valid(identity.symbols) ||
    stableHash(identity.fault) !== stableHash(identity.symbols) ||
    identity.logHash !== contentHash(log) || identity.mapHash !== contentHash(map) ||
    names !== undefined && identity.nameCacheHash !== contentHash(names)) throw Error('SYMBOL_IDENTITY: 构建或资料不匹配');
  const labels = { 'Module name': 'bundleName', Version: 'versionName', VersionCode: 'versionCode',
    ReleaseType: 'mode', 'Build UUID': 'buildId', 'Application build ID': 'buildId', Product: 'product' } as const;
  for (const [label, key] of Object.entries(labels)) {
    const found = new RegExp(`^\\s*${label}\\s*:\\s*(.+)$`, 'mi').exec(log)?.[1]?.trim();
    if (found !== undefined && found !== String(identity.fault[key as keyof SymbolBuild]))
      throw Error(`SYMBOL_IDENTITY: 日志 ${label} 与构建声明不同`);
  }
  return true;
}
function originalName(cache: any, file: string, generated: string, line: number): string | undefined {
  const entry = cache?.[file];
  const matches = new Set<string>();
  for (const map of [entry?.MemberMethodCache, entry?.IdentifierCache]) {
    if (!map || typeof map !== 'object' || Array.isArray(map)) continue;
    for (const [key, value] of Object.entries(map)) {
      if (value !== generated) continue;
      const ranged = /^(.*):(\d+):(\d+)$/.exec(key);
      if (ranged && line >= Number(ranged[2]) && line <= Number(ranged[3]))
        matches.add(ranged[1].replace(/^.*#/, ''));
    }
  }
  return matches.size === 1 ? [...matches][0] : undefined;
}
export function analyzeSourceMap(log: string, mapText: string, options: { identity?: SymbolIdentity; nameCache?: string; frameText?: string } = {}) {
  if (typeof log !== 'string' || typeof mapText !== 'string' || Buffer.byteLength(log) > 2 * 1024 * 1024 ||
    Buffer.byteLength(mapText) > 64 * 1024 * 1024 || options.nameCache && Buffer.byteLength(options.nameCache) > 8 * 1024 * 1024)
    throw Error('SOURCEMAP_LIMIT');
  const verified = verifyIdentity(log, mapText, options.identity, options.nameCache);
  const value = JSON.parse(mapText), cache = options.nameCache ? JSON.parse(options.nameCache) : undefined;
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('SOURCEMAP_SCHEMA');
  const entries = value.version === 3 ? [[value.file ?? '', value] as const] : Object.entries(value);
  if (!entries.length || entries.length > 5000) throw Error('SOURCEMAP_LIMIT');
  const maps = entries.map(([key, map]) => decode(key, map));
  const missing: string[] = verified ? [] : ['缺少可核对的故障构建与符号归档清单；映射仅为参考位置'];
  const frames: { raw: string; generated: Position; original?: Position; verified: boolean; reason?: string }[] = [];
  for (const match of (options.frameText ?? log).matchAll(/\bat\s+(\S+)(?:\s+[^()\r\n]+)?\s+\(([^()\r\n]+):(\d+):(\d+)\)/g)) {
    if (frames.length >= 200) { missing.push('栈帧超过200项'); break; }
    const generated = { name: match[1], file: match[2], line: Number(match[3]), column: Number(match[4]) };
    const exact = maps.filter(m => m.key === generated.file);
    const candidates = exact.length ? exact : maps.filter(m => m.file === generated.file ||
      m.key.includes('|') && `${m.key.split('|')[0]}/${m.key.split('|').slice(3).join('|')}` === generated.file);
    const row = candidates.length === 1 ? candidates[0].lines[generated.line - 1] : undefined;
    let original: Position | undefined;
    if (row && generated.column >= 1) {
      let low = 0, high = row.length;
      while (low < high) {
        const middle = (low + high) >>> 1;
        if (row[middle].column <= generated.column - 1) low = middle + 1; else high = middle;
      }
      original = low ? row[low - 1].original : undefined;
    }
    if (original) original = { ...original, name: originalName(cache, original.file, generated.name, original.line) ??
      original.name ?? generated.name, file: redact(path.posix.normalize(original.file)) };
    const reason = original ? undefined : candidates.length > 1 ? '映射路径有歧义' : '此帧没有可用映射';
    frames.push({ raw: redact(match[0]), generated, original, verified: verified && !!original, reason });
  }
  if (!frames.length) missing.push('没有可识别的 JS/ArkTS 行列栈');
  if (frames.some(f => !f.original)) missing.push('部分帧未还原；保留原始位置');
  return { status: missing.length ? 'incomplete' as const : 'completed' as const, missing, frames,
    summary: `已还原 ${frames.filter(f => f.original).length}/${frames.length} 个栈帧`,
    identityBasis: verified ? 'caller-manifest' : 'unverified',
    notes: ['清单身份核对不证明清单签发方可信；faultlogger Fingerprint 不作为应用构建 ID。', '源码位置不等于业务根因。'] };
}
