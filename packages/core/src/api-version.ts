/**
 * HarmonyOS 版本与 API Level 的语义化解析。
 *
 * DevEco Studio 26 / HarmonyOS 7 起，部分工程声明使用 `26.0.0` 这类语义化
 * 版本，同时旧工程仍使用 `20` 或 `6.0.0`。这里只收录已核对的映射：
 * HarmonyOS 6.0.0 = API 20，HarmonyOS 7.0.0 = API 26。
 * 未知版本不猜测，由调用方保留缺证。
 */
const PLATFORM_API: Record<string, number> = {
  '6.0.0': 20,
  '7.0.0': 26
};

export interface ApiVersionInfo {
  /** API Level，例如 20 / 26。 */
  level: number;
  /** 原始声明文本。 */
  raw: string;
  /** 能识别出的平台版本，例如 7.0.0；纯 API Level 声明时为 undefined。 */
  platform?: string;
}

export function parseApiVersion(value: unknown): ApiVersionInfo | undefined {
  if (typeof value === 'number') {
    return Number.isInteger(value) && value >= 1 ? { level: value, raw: String(value) } : undefined;
  }
  if (typeof value !== 'string') return undefined;
  const raw = value.trim();
  if (!raw) return undefined;
  const parenthesis = /\((\d+)\)$/.exec(raw);
  if (parenthesis) {
    const level = Number(parenthesis[1]);
    if (Number.isInteger(level) && level >= 1) {
      const platform = raw.slice(0, parenthesis.index).trim();
      return { level, raw, ...(/^\d+\.\d+\.\d+$/.test(platform) ? { platform } : {}) };
    }
    return undefined;
  }
  const api = /^api\s*(?:level\s*)?(\d+)$/i.exec(raw);
  if (api) return { level: Number(api[1]), raw };
  if (/^\d+$/.test(raw)) {
    const level = Number(raw);
    return Number.isInteger(level) && level >= 1 ? { level, raw } : undefined;
  }
  const semantic = /^(\d+)\.(\d+)\.(\d+)$/.exec(raw);
  if (semantic) {
    const mapped = PLATFORM_API[`${Number(semantic[1])}.${Number(semantic[2])}.${Number(semantic[3])}`];
    if (mapped) return { level: mapped, raw, platform: raw };
    // 新工具链也把 API Level 直接写成 `26.0.0`；主版本 >= 10 时按 API 主版本解释。
    const major = Number(semantic[1]);
    if (Number.isInteger(major) && major >= 10) return { level: major, raw, platform: raw };
    return undefined;
  }
  return undefined;
}

/** 解析 API Level；无法识别时返回 undefined，不按文件名或字符串排序猜测。 */
export function parseApiLevel(value: unknown): number | undefined {
  return parseApiVersion(value)?.level;
}

/** 用于展示：优先 `26.0.0 (API 26)`，其次 `API 26`。 */
export function formatApiLevel(value: unknown): string {
  const parsed = parseApiVersion(value);
  if (!parsed) return String(value ?? 'unknown');
  return parsed.platform && parsed.platform !== String(parsed.level) ?
    `${parsed.platform} (API ${parsed.level})` : `API ${parsed.level}`;
}

/** 比较两个 API 声明；任一无法识别时返回 undefined，调用方必须保留缺口。 */
export function compareApiLevels(left: unknown, right: unknown): number | undefined {
  const a = parseApiLevel(left), b = parseApiLevel(right);
  if (a === undefined || b === undefined) return undefined;
  return a === b ? 0 : a > b ? 1 : -1;
}

/** 判断目标 API 是否满足最低要求；无法识别时返回 undefined。 */
export function meetsApi(target: unknown, required: unknown): boolean | undefined {
  const comparison = compareApiLevels(target, required);
  return comparison === undefined ? undefined : comparison >= 0;
}

/**
 * 解析 SDK 平台版本（如 26.0.0 / 26.0.1）。API Level 相同不代表补丁声明相同：
 * `26.0.0` 与 `26.0.1` 都是 API 26，但后者可能包含前者没有的成员声明。
 * 无法识别的文本不猜测。
 */
export function parsePlatformVersion(value: unknown): [number, number, number] | undefined {
  if (typeof value !== 'string') return undefined;
  const raw = value.trim();
  const semantic = /^(\d+)\.(\d+)\.(\d+)$/.exec(raw);
  if (semantic) {
    const parts: [number, number, number] = [Number(semantic[1]), Number(semantic[2]), Number(semantic[3])];
    return parts.every(item => Number.isSafeInteger(item) && item >= 0) ? parts : undefined;
  }
  // 纯 API Level（例如 `26`）只表示平台主版本，不足以比较补丁差异。
  if (/^\d+$/.test(raw)) {
    const major = Number(raw);
    return Number.isSafeInteger(major) && major >= 1 ? [major, 0, 0] : undefined;
  }
  return undefined;
}

/** 比较两个 SDK 平台版本；任一方无法识别时返回 undefined。 */
export function comparePlatformVersions(left: unknown, right: unknown): number | undefined {
  const a = parsePlatformVersion(left), b = parsePlatformVersion(right);
  if (!a || !b) return undefined;
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i] ? 1 : -1;
  return 0;
}

/** 判断当前平台版本是否满足声明的最低平台版本；无法识别时返回 undefined。 */
export function meetsPlatformVersion(available: unknown, required: unknown): boolean | undefined {
  const comparison = comparePlatformVersions(available, required);
  return comparison === undefined ? undefined : comparison >= 0;
}

/** 只解释官方列表中已知的命名；其它命名交由 DevEco CLI 判断。 */
export function parseCompatSdkVersion(value: string) {
  const match = /^HarmonyOS_(\d+\.\d+\.\d+(?:\(\d+\))?)_(Release|Beta(\d+))$/.exec(value);
  if (!match) return undefined;
  const version = parseApiVersion(match[1]);
  return version?.platform ? { api: version.level, platform: version.platform,
    beta: match[3] === undefined ? null : Number(match[3]) } : undefined;
}

export function compareCompatSdkVersions(left: string, right: string): number | undefined {
  const a = parseCompatSdkVersion(left), b = parseCompatSdkVersion(right);
  if (!a || !b) return left === right ? 0 : undefined;
  const platformOrder = comparePlatformVersions(a.platform, b.platform);
  if (platformOrder === undefined) return undefined;
  return a.api - b.api || platformOrder ||
    (a.beta === null ? Number.MAX_SAFE_INTEGER : a.beta) - (b.beta === null ? Number.MAX_SAFE_INTEGER : b.beta);
}
