/** 实验数据项；用于展示与序列化，不含账号或设备数据。 */
export class LabItem {
  id: string = '';
  title: string = '';
  constructor(id: string, title: string) { this.id = id; this.title = title; }
}

/** 返回有界、有限的数值，拒绝 NaN/Infinity。 */
export function boundedValue(value: number, maximum: number): number {
  if (!Number.isFinite(value) || !Number.isFinite(maximum) || maximum < 0) {
    throw new RangeError('LAB_NON_FINITE');
  }
  return Math.max(0, Math.min(maximum, value));
}

/** 创建最多500条本地开发数据。 */
export function createLabItems(count: number): LabItem[] {
  const items: LabItem[] = [];
  for (let i: number = 0; i < Math.floor(boundedValue(count, 500)); i++) {
    items.push(new LabItem(String(i), 'Local item ' + i));
  }
  return items;
}

/** 验证字节读写边界，避免索引加宽度越界。 */
export function validByteRange(offset: number, width: number, capacity: number): boolean {
  return Number.isInteger(offset) && Number.isInteger(width) && Number.isInteger(capacity) &&
    offset >= 0 && width > 0 && capacity >= 0 && offset <= capacity - width;
}

/** 为计时结果生成无地区依赖的摘要。 */
export function durationLabel(milliseconds: number): string {
  return boundedValue(milliseconds, 86400000).toFixed(2) + ' ms';
}

/** 正常对照：输入校验后解析JSON，错误由调用者处理。 */
export function parseLabJson(text: string): Object { return JSON.parse(text) as Object; }

/** 正常对照：URI 解码，非法输入由调用者处理。 */
export function decodeLabUri(text: string): string { return decodeURIComponent(text); }

/** 正常对照：限定小数位0～100，避免非法格式化参数。 */
export function formatLabNumber(value: number, fraction: number): string {
  return value.toFixed(Math.floor(boundedValue(fraction, 100)));
}

/** 正常对照：序列化无循环的本地数组。 */
export function serializeLabItems(items: LabItem[]): string { return JSON.stringify(items); }

/** JSON崩溃实验：仅从系统确认后的独立事件触发。 */
export function crashInvalidJson(): void { parseLabJson('{"title":'); }

/** URI崩溃实验：百分号编码不完整。 */
export function crashInvalidUri(): void { decodeLabUri('%GG'); }

/** 数组长度崩溃实验：负长度。 */
export function crashArrayLength(): void {
  const invalid: number = -1;
  const items: number[] = new Array<number>(invalid);
  console.info(String(items.length));
}

/** 日期崩溃实验：非法日期无法转为ISO。 */
export function crashInvalidTime(): void { new Date('not-a-date').toISOString(); }

/** 小数位崩溃实验：绕过正常校验路径使用101位。 */
export function crashFraction(): void { const digits: number = 101; (1.25).toFixed(digits); }

/** 正则崩溃实验：量词没有前置目标。 */
export function crashRegexRepeat(): void { const pattern: string = '*'; new RegExp(pattern); }

/** DataView崩溃实验：4字节容量在偏移2读取4字节。 */
export function crashViewRange(): void { new DataView(new ArrayBuffer(4)).getInt32(2); }

/** 空值崩溃实验：模拟异步数据尚未取得时强行读取。 */
export function crashMissingItem(): void {
  const items: LabItem[] = [];
  const missing: LabItem | undefined = items[0];
  console.info((missing as LabItem).title);
}

class CyclicLabNode { next: CyclicLabNode | undefined = undefined; }

/** 循环JSON崩溃实验：序列化自引用对象。 */
export function crashCircularJson(): void {
  const node = new CyclicLabNode();
  node.next = node;
  JSON.stringify(node);
}

/** 仅分发受控实验ID；未知ID拒绝，正常路径不调用。 */
export function triggerLabCrash(id: string): void {
  if (id === 'json') { crashInvalidJson(); }
  else if (id === 'uri') { crashInvalidUri(); }
  else if (id === 'array-length') { crashArrayLength(); }
  else if (id === 'date') { crashInvalidTime(); }
  else if (id === 'fraction') { crashFraction(); }
  else if (id === 'regex') { crashRegexRepeat(); }
  else if (id === 'view') { crashViewRange(); }
  else if (id === 'missing') { crashMissingItem(); }
  else if (id === 'circular') { crashCircularJson(); }
  else { throw new Error('LAB_UNKNOWN_CRASH'); }
}

export const LAB_CRASH_IDS: string[] = ['json', 'uri', 'array-length', 'date', 'fraction', 'regex', 'view', 'missing', 'circular'];
export const LAB_WORK_IDS: string[] = ['cpu', 'allocation', 'serialization', 'logging', 'state', 'retention'];
