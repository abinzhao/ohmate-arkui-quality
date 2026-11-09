import { describe, it, expect } from '@ohos/hypium';
import { FieldFocusGesture } from '../../../main/ets/InputFocus';

export default function inputFocusTest(): void {
  describe('InputFocusTest', () => {
    it('shortTouchRequestsDeferredFocus', 0, () => {
      const gesture = new FieldFocusGesture();
      expect(gesture.begin('query', 24, 80, false)).assertTrue();
      expect(gesture.end('query', 24, 80)).assertEqual('query');
      expect(gesture.end('query', 24, 80)).assertEqual('');
    });

    it('dragKeepsAncestorScrollAndDoesNotFocus', 0, () => {
      const gesture = new FieldFocusGesture();
      expect(gesture.begin('query', 24, 80, false)).assertTrue();
      gesture.move('query', 24, 96);
      expect(gesture.end('query', 24, 96)).assertEqual('');
    });

    it('editingFieldKeepsNativeCaretHandling', 0, () => {
      const gesture = new FieldFocusGesture();
      expect(gesture.begin('query', 24, 80, true)).assertFalse();
      expect(gesture.end('query', 24, 80)).assertEqual('');
    });
  });
}
