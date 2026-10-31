/** 公开箭头函数 */
export const add = (a: number, b: number = 2): number => a + b;
/** 函数表达式 */
export const echo = function(value: string): string { return value; };
const local = (value: string): string => value.trim();
export { local as format };
export default function scale(value: number): number { return value * 2; }
export const Tools = {
  normalize(value: string): string { return value.trim(); },
  format: (value: number): string => String(value),
  nested: { double(value: number): number { return value * 2; } }
};
export class Service {
  parse = (value: string): string => value;
  private hidden = (): void => {};
}
