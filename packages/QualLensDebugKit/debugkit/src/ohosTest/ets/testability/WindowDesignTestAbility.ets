import { common, UIAbility } from '@kit.AbilityKit';
import { window } from '@kit.ArkUI';

export const WINDOW_DESIGN_PAGE = 'testability/pages/WindowDesignFixture';
export const WINDOW_DESIGN_CHILD = 'ql-design-window-B';

export default class WindowDesignTestAbility extends UIAbility {
  static stage: window.WindowStage | undefined;
  static currentContext: common.UIAbilityContext | undefined;

  onWindowStageCreate(stage: window.WindowStage): void {
    stage.loadContent(WINDOW_DESIGN_PAGE).then(() => {
      WindowDesignTestAbility.stage = stage;
      WindowDesignTestAbility.currentContext = this.context;
    }).catch((error: Error) => console.error('窗口测试夹具加载失败：' + error.message));
  }

  onWindowStageDestroy(): void {
    WindowDesignTestAbility.stage = undefined;
    WindowDesignTestAbility.currentContext = undefined;
  }
}
