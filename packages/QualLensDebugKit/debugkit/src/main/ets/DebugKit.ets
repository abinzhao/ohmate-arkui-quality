/** 由发行版本同步脚本和 HAR 清单一起更新，供运行信息及导出使用。 */
export const KIT_VERSION: string = '0.8.9-rc.1';

/** 保留固定标记供生产产物排除检查使用。导入模块不启动任何工作。 */
export function debugKitVersion(): string {
  return 'QUALLENS_DEBUG_KIT_RUNTIME_0.3.0';
}
