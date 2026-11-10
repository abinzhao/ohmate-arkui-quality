import { redact } from '@quallens/core';

/** 结构化证据与评估在字段内脱敏，避免修改 JSON 的反斜杠、引号和布尔值。 */
export function redactModelContent(text: string, credential?: string): string {
  const safeText = (value: string) => redact(credential ? value.split(credential).join('[redacted-key]') : value);
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch { return safeText(text); }
  const walk = (value: unknown, depth: number): unknown => {
    if (depth > 64) throw Error('MODEL_JSON_DEPTH');
    if (typeof value === 'string') return safeText(value);
    if (Array.isArray(value)) return value.map(item => walk(item, depth + 1));
    if (value !== null && typeof value === 'object') {
      return Object.fromEntries(Object.entries(value).map(([key, item]) => [safeText(key),
        /(?:password|passwd|token|secret|api[_-]?key|authorization|cookie)$/i.test(key)
          ? '[redacted]' : walk(item, depth + 1)]));
    }
    return value;
  };
  return JSON.stringify(walk(parsed, 0));
}
