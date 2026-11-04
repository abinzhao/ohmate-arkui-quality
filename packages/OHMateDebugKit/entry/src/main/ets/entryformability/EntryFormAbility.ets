import { FormExtensionAbility, formBindingData, formProvider } from '@kit.FormKit';
import { Want } from '@kit.AbilityKit';
import { BusinessError } from '@kit.BasicServicesKit';

// 持久验证夹具：真实 form 扩展用于覆盖服务卡片声明、数据传递与刷新回调。
export default class EntryFormAbility extends FormExtensionAbility {
  private buildData(): formBindingData.FormBindingData {
    return formBindingData.createFormBindingData({
      title: 'OHMate',
      updatedAt: new Date().toISOString()
    });
  }

  onAddForm(want: Want): formBindingData.FormBindingData {
    const dimension: Object | undefined = want.parameters?.['ohos.extra.param.key.form_dimension'];
    console.info('OHMate form added: ' + want.bundleName + ', dimension: ' + JSON.stringify(dimension));
    return this.buildData();
  }

  onUpdateForm(formId: string): void {
    console.info('OHMate form update incoming: ' + formId);
    formProvider.updateForm(formId, this.buildData())
      .then(() => {
        console.info('OHMate form update pushed: ' + formId);
      })
      .catch((error: BusinessError) => {
        console.error('OHMate form update failed: ' + JSON.stringify(error));
      });
  }

  onRemoveForm(formId: string): void {
    console.info('OHMate form removed: ' + formId);
  }
}
