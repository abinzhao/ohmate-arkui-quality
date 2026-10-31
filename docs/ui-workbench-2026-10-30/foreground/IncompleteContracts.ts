/** 保留泛型契约，不生成未经验证的调用。 */
export function identity<T>(value: T): T {
  return value;
}

const fieldName: string = 'format';

/** 动态成员名称仅用于文档提取边界验证。 */
export const DynamicTools = {
  [fieldName]: (value: string): string => value
};
