/** 计算已完成项目占比。 */
export function completionRatio(completed: number, total: number): number {
  return total > 0 ? completed / total : 0;
}

/** 提供公开的质量统计方法。 */
export class QualityMath {
  static remaining(completed: number, total: number): number {
    return Math.max(0, total - completed);
  }

  formatRatio(value: number): string {
    return (value * 100).toFixed(0) + '%';
  }
}
