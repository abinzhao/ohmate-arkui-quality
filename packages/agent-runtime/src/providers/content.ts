import { redact, SENSITIVE_FIELD } from '@quallens/core';
import { stableHash } from '@quallens/contracts';

/** 对照只允许已批准的文本；传输的二次脱敏若改变消息则不发送。 */
export function verifyApprovedModelMessages(messages: { role: string; content: string; images?: readonly unknown[] }[],
  key: string | undefined, expectedHash: string | undefined): void {
  if (expectedHash === undefined) return;
  if (messages.some(message => message.images?.length) ||
    stableHash(messages.map(({ role, content }) => ({ role, content: redactModelContent(content, key) }))) !== expectedHash)
    throw Error('MODEL_APPROVED_PAYLOAD_CHANGED');
}

/** 仅暂存可能是完整 Key 的后缀，防止服务把认证值分片回显给界面或报告。 */
export class StreamKeyFilter {
  private prefix = '';
  constructor(private readonly key?: string) {}
  push(chunk: string): string {
    if (!this.key) return chunk;
    const safe = (this.prefix + chunk).split(this.key).join('[redacted-key]');
    let length = Math.min(this.key.length - 1, safe.length);
    while (length > 0 && !this.key.startsWith(safe.slice(-length))) length--;
    this.prefix = length ? safe.slice(-length) : '';
    return length ? safe.slice(0, -length) : safe;
  }
  finish(): string {
    const prefix = this.prefix;
    this.prefix = '';
    return prefix;
  }
}

/** 结构化证据与评估在字段内脱敏，避免修改 JSON 的反斜杠、引号和布尔值。 */
export function redactModelContent(text: string, credential?: string): string {
  const safeText = (value: string) => redact(credential ? value.split(credential).join('[redacted-key]') : value);
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch { return safeText(text); }
  const walk = (value: unknown, depth: number): unknown => {
    if (depth > 64) throw Error('MODEL_JSON_DEPTH');
    if (typeof value === 'string') {
      const trimmed = value.trim();
      // 字符串值本身可能是嵌套 JSON；有界递归，避免转义 JSON 中的凭据逃逸。
      if (depth < 64 && trimmed.length > 1 && /^[{[]/.test(trimmed) && Buffer.byteLength(trimmed) <= 256 * 1024) {
        try {
          const nested = JSON.parse(trimmed) as unknown;
          if (nested !== null && typeof nested === 'object') return JSON.stringify(walk(nested, depth + 1));
        } catch { /* 普通字符串按文本脱敏。 */ }
      }
      return safeText(value);
    }
    if (Array.isArray(value)) return value.map(item => walk(item, depth + 1));
    if (value !== null && typeof value === 'object') {
      return Object.fromEntries(Object.entries(value).map(([key, item]) => [safeText(key),
        SENSITIVE_FIELD.test(key) ? '[redacted]' : walk(item, depth + 1)]));
    }
    return value;
  };
  return JSON.stringify(walk(parsed, 0));
}
