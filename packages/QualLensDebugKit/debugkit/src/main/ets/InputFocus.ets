const DRAG_THRESHOLD_VP: number = 8;

export class FieldFocusGesture {
  private target: string = '';
  private startX: number = 0;
  private startY: number = 0;
  private dragged: boolean = false;

  begin(target: string, x: number, y: number, editing: boolean): boolean {
    this.cancel();
    if (editing || target.length === 0) { return false; }
    this.target = target;
    this.startX = x;
    this.startY = y;
    return true;
  }

  move(target: string, x: number, y: number): void {
    if (target !== this.target) { return; }
    if (Math.abs(x - this.startX) >= DRAG_THRESHOLD_VP || Math.abs(y - this.startY) >= DRAG_THRESHOLD_VP) {
      this.dragged = true;
    }
  }

  end(target: string, x: number, y: number): string {
    this.move(target, x, y);
    const result: string = target === this.target && !this.dragged ? target : '';
    this.cancel();
    return result;
  }

  cancel(): void {
    this.target = '';
    this.startX = 0;
    this.startY = 0;
    this.dragged = false;
  }
}
