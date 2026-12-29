import { WINDOW_DESIGN_CHILD } from '../WindowDesignTestAbility';

@Entry
@ComponentV2
struct WindowDesignFixture {
  @Local rootId: string = '';
  @Local inputId: string = '';

  aboutToAppear(): void {
    const pane = this.getUIContext().getWindowName() === WINDOW_DESIGN_CHILD ? 'B' : 'A';
    this.rootId = 'ql-design-window-root-' + pane;
    this.inputId = 'ql-design-window-input-' + pane;
  }

  build() {
    Column({ space: 12 }) {
      Text(this.rootId)
      TextInput({ placeholder: '输入测试' }).id(this.inputId).height(48)
    }.id(this.rootId).width('100%').height('100%').padding(16).backgroundColor(Color.White)
  }
}
