/**
 * 1-based line/column for an offset in decoded text.
 *
 * Findings historically carried only `range` offsets. Editors and CI annotate
 * with line/column, so every producer publishes both from the same text.
 * `LineIndex` caches line starts for files that emit many findings.
 */
export interface Position { line: number; column: number }
export class LineIndex {
  private readonly starts: number[] = [0];
  readonly length: number;
  constructor(private readonly text: string) {
    this.length = text.length;
    for (let index = 0; index < text.length; index++) {
      if (text.charCodeAt(index) === 10) this.starts.push(index + 1);
    }
  }
  at(offset: number): Position {
    const limit = Math.max(0, Math.min(Math.trunc(offset), this.text.length));
    let low = 0, high = this.starts.length - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (this.starts[middle] <= limit) low = middle; else high = middle - 1;
    }
    return { line: low + 1, column: limit - this.starts[low] + 1 };
  }
}
export function positionAt(text: string, offset: number): Position {
  return new LineIndex(text).at(offset);
}
