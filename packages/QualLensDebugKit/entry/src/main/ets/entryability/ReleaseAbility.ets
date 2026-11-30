import { UIAbility } from '@kit.AbilityKit';
import { window } from '@kit.ArkUI';

export default class ReleaseAbility extends UIAbility {
  onWindowStageCreate(windowStage: window.WindowStage): void {
    windowStage.loadContent('pages/ReleaseIndex', (error) => {
      if (error.code) {
        console.error('ReleaseIndex load failed: ' + error.code);
      }
    });
  }
}
