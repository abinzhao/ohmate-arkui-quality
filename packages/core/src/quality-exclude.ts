import fs from 'node:fs/promises';
import path from 'node:path';
import { contentHash } from '@quallens/contracts';

/** The only supported on-disk exclusion schema. */
export const QUALITY_EXCLUDE_SCHEMA = 'quallens.quality-exclude/1.0';
const MAX_ENTRIES = 500;
const MAX_PATTERN = 1024;
const MAX_REASON = 500;

export interface QualityExcludeConfig {
  schemaVersion: typeof QUALITY_EXCLUDE_SCHEMA;
  paths: string[];
  globs: string[];
  reasons: Record<string, string>;
}

export interface QualityExcludeLoad {
  /** False when the optional file is absent; absence is not a gap. */
  present: boolean;
  config?: QualityExcludeConfig;
  /** A user-visible gap for an existing but unusable file. */
  gap?: string;
  /** Hash of the raw file, for scan input identity. */
  hash?: string;
}

export interface QualityExcludeMatch {
  kind: 'path' | 'glob';
  pattern: string;
  reason: string;
}

export interface QualityExcludeSummary {
  test: number;
  configured: number;
  reasons: { pattern: string; reason: string; count: number }[];
}

/** Normalize one project-relative path; reject absolute paths and traversal. */
export function normalizeExcludePath(value: string): string {
  if (typeof value !== 'string') throw Error('必须是字符串');
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > MAX_PATTERN || /[\u0000-\u001f]/.test(trimmed)) throw Error('不能为空或包含控制字符');
  const normalized = trimmed.replaceAll('\\', '/');
  if (/^[A-Za-z]:\//.test(normalized) || normalized.startsWith('//') || normalized.startsWith('/') || normalized.startsWith('~'))
    throw Error('必须是项目相对路径，不能是绝对路径');
  const parts = normalized.split('/').filter(part => part !== '' && part !== '.');
  if (!parts.length || parts.some(part => part === '..')) throw Error('不能包含 ..');
  return parts.join('/');
}

/** Normalize one project-relative glob; `*`, `**`, `?` and `[]` are supported. */
export function normalizeExcludeGlob(value: string): string {
  const normalized = normalizeExcludePath(value);
  if (normalized.startsWith('!')) throw Error('不支持取反 glob');
  // Compile at parse time: an invalid range such as `[z-a]` must become a
  // readable config gap, not a crash while matching the first finding.
  try { globToRegExp(normalized); }
  catch { throw Error('glob 字符类无效'); }
  return normalized;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Compiled patterns are reused across findings and scans. */
const GLOB_CACHE = new Map<string, RegExp>();
const MAX_GLOB_CACHE = 1000;
/** Path membership is checked once per config object, not linearly per finding. */
const PATH_SETS = new WeakMap<QualityExcludeConfig, Set<string>>();

/** Small, dependency-free glob matcher for the project-relative patterns we accept. */
export function globToRegExp(glob: string): RegExp {
  const cached = GLOB_CACHE.get(glob);
  if (cached) return cached;
  let source = '^';
  for (let index = 0; index < glob.length; index += 1) {
    const char = glob[index]!;
    if (char === '*') {
      if (glob[index + 1] === '*') {
        index += 1;
        if (glob[index + 1] === '/') {
          index += 1;
          source += '(?:.*/)?';
        } else source += '.*';
      } else source += '[^/]*';
    } else if (char === '?') source += '[^/]';
    else if (char === '[') {
      const end = glob.indexOf(']', index + 1);
      if (end > index + 1) {
        let body = glob.slice(index + 1, end);
        if (body.startsWith('!')) body = `^${body.slice(1)}`;
        source += `[${body}]`;
        index = end;
      } else source += '\\[';
    } else source += escapeRegExp(char);
  }
  let regex: RegExp;
  try { regex = new RegExp(`${source}$`); }
  catch { throw Error('GLOB_INVALID'); }
  if (GLOB_CACHE.size >= MAX_GLOB_CACHE) GLOB_CACHE.clear();
  GLOB_CACHE.set(glob, regex);
  return regex;
}

function invalid(message: string): QualityExcludeLoad {
  return { present: true, gap: `排除清单无法读取：${message}` };
}

function parseConfig(value: unknown): QualityExcludeConfig {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('根节点必须是对象');
  const record = value as Record<string, unknown>;
  if (record.schemaVersion !== QUALITY_EXCLUDE_SCHEMA)
    throw Error(`schemaVersion 必须是 ${QUALITY_EXCLUDE_SCHEMA}`);
  const pathsRaw = record.paths === undefined ? [] : record.paths;
  const globsRaw = record.globs === undefined ? [] : record.globs;
  if (!Array.isArray(pathsRaw) || !Array.isArray(globsRaw)) throw Error('paths 和 globs 必须是数组');
  if (pathsRaw.length + globsRaw.length > MAX_ENTRIES) throw Error(`条目不能超过 ${MAX_ENTRIES} 个`);
  const paths = pathsRaw.map(item => {
    if (typeof item !== 'string') throw Error('paths 只能包含字符串');
    return normalizeExcludePath(item);
  });
  const globs = globsRaw.map(item => {
    if (typeof item !== 'string') throw Error('globs 只能包含字符串');
    return normalizeExcludeGlob(item);
  });
  const reasonsRaw = record.reasons === undefined ? {} : record.reasons;
  if (!reasonsRaw || typeof reasonsRaw !== 'object' || Array.isArray(reasonsRaw)) throw Error('reasons 必须是对象');
  const reasons: Record<string, string> = {};
  for (const [key, reason] of Object.entries(reasonsRaw)) {
    if (typeof reason !== 'string' || !reason.trim() || reason.length > MAX_REASON)
      throw Error(`reasons.${key} 必须是非空字符串且不超过 ${MAX_REASON} 字符`);
    const normalized = key.includes('*') || key.includes('?') || key.includes('[')
      ? normalizeExcludeGlob(key) : normalizeExcludePath(key);
    reasons[normalized] = reason.trim();
  }
  return { schemaVersion: QUALITY_EXCLUDE_SCHEMA, paths: [...new Set(paths)], globs: [...new Set(globs)], reasons };
}

/**
 * Read the optional project exclusion file.
 *
 * A missing file is a valid no-op. An existing file that cannot be read,
 * parsed or validated is returned as a gap so the caller can keep checking and
 * still tell the user why the exclusions were not applied.
 */
export async function readQualityExclude(root: string): Promise<QualityExcludeLoad> {
  const file = path.join(root, '.quallens', 'quality-exclude.json');
  let raw: string;
  try {
    raw = await fs.readFile(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { present: false };
    return { present: true, gap: `排除清单无法读取：${String(error).slice(0, 300)}` };
  }
  const hash = contentHash(raw);
  let parsed: unknown;
  try { parsed = JSON.parse(raw); }
  catch (error) { return { ...invalid(`JSON 格式非法：${String(error).slice(0, 300)}`), hash }; }
  try { return { present: true, config: parseConfig(parsed), hash }; }
  catch (error) { return { ...invalid(String(error).slice(0, 300)), hash }; }
}

function normalizeFile(file: string): string | undefined {
  try { return normalizeExcludePath(file); } catch { return undefined; }
}

/** Match one project-relative file against a validated exclusion config. */
export function qualityExcludeMatch(file: string, config: QualityExcludeConfig | undefined): QualityExcludeMatch | undefined {
  if (!config) return undefined;
  const normalized = normalizeFile(file);
  if (!normalized) return undefined;
  let paths = PATH_SETS.get(config);
  if (!paths) { paths = new Set(config.paths); PATH_SETS.set(config, paths); }
  if (paths.has(normalized)) {
    return { kind: 'path', pattern: normalized, reason: config.reasons[normalized] ?? '排除清单中的路径' };
  }
  for (const glob of config.globs) {
    let regex: RegExp;
    try { regex = globToRegExp(glob); } catch { continue; }
    if (!regex.test(normalized)) continue;
    return { kind: 'glob', pattern: glob, reason: config.reasons[glob] ?? `匹配排除 glob ${glob}` };
  }
  return undefined;
}

/** Whether one project-relative file is excluded by the user's config. */
export function isExcludedPath(file: string, config: QualityExcludeConfig | undefined): boolean {
  return Boolean(qualityExcludeMatch(file, config));
}

/** Merge per-file matches into the compact summary returned by checks. */
export function qualityExcludeSummary(matches: QualityExcludeMatch[], test: number): QualityExcludeSummary {
  const counts = new Map<string, { pattern: string; reason: string; count: number }>();
  for (const match of matches) {
    const key = `${match.kind}:${match.pattern}`;
    const current = counts.get(key);
    if (current) current.count += 1;
    else counts.set(key, { pattern: match.pattern, reason: match.reason, count: 1 });
  }
  return { test, configured: matches.length,
    reasons: [...counts.values()].sort((a, b) => a.pattern.localeCompare(b.pattern)).slice(0, 20) };
}
