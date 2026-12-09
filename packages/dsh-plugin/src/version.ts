/**
 * DSH 插件与 CLI 的版本兼容窗口。
 *
 * 插件与 CLI 通过 JSON 边界协作，0.2 起命令面保持兼容；每次发布只调整上界，
 * 不再把兼容范围写死成单个小版本（此前硬编码 0.2.x 会让 0.5/0.6 的 CLI 全部被拒绝）。
 */
export const MIN_CLI_VERSION = '0.2.0';
/** 上界不包含；发布新小版本时与插件版本同步更新。 */
export const MAX_CLI_VERSION_EXCLUSIVE = '0.8.0';

interface ParsedVersion { major: number; minor: number; patch: number }

function parse(version: string): ParsedVersion | undefined {
  const match = /^(\d+)\.(\d+)\.(\d+)(?:[-+].*)?$/.exec(version.trim());
  if (!match) return undefined;
  const major = Number(match[1]), minor = Number(match[2]), patch = Number(match[3]);
  if (![major, minor, patch].every(Number.isSafeInteger)) return undefined;
  return { major, minor, patch };
}

function compare(left: ParsedVersion, right: ParsedVersion): number {
  return left.major - right.major || left.minor - right.minor || left.patch - right.patch;
}

/** 只接受可解析且落在 [MIN_CLI_VERSION, MAX_CLI_VERSION_EXCLUSIVE) 的 CLI 版本。 */
export function isSupportedCliVersion(version: string): boolean {
  const parsed = parse(version);
  if (!parsed) return false;
  const min = parse(MIN_CLI_VERSION)!;
  const max = parse(MAX_CLI_VERSION_EXCLUSIVE)!;
  return compare(parsed, min) >= 0 && compare(parsed, max) < 0;
}
