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
