import { FormExtensionAbility, formBindingData, formProvider } from '@kit.FormKit';
import { Want } from '@kit.AbilityKit';
import { BusinessError } from '@kit.BasicServicesKit';

// 持久验证夹具：真实 form 扩展用于覆盖服务卡片声明、数据传递、事件交互与刷新回调。
// source 区分首次添加、定时刷新和卡片事件，便于在真机上直接观察回调路径。
export default class EntryFormAbility extends FormExtensionAbility {
  private buildData(source: string): formBindingData.FormBindingData {
    return formBindingData.createFormBindingData({
      title: 'QualLens',
      source: source,
      updatedAt: new Date().toISOString()
    });
  }

  onAddForm(want: Want): formBindingData.FormBindingData {
    const dimension: Object | undefined = want.parameters?.['ohos.extra.param.key.form_dimension'];
    console.info('QualLens form added: ' + want.bundleName + ', dimension: ' + JSON.stringify(dimension));
    return this.buildData('add');
  }

  onFormEvent(formId: string, message: string): void {
    console.info('QualLens form event: ' + formId + ', message: ' + message);
    formProvider.updateForm(formId, this.buildData('event'))
      .then(() => {
        console.info('QualLens form event update pushed: ' + formId);
      })
      .catch((error: BusinessError) => {
        console.error('QualLens form event update failed: ' + JSON.stringify(error));
      });
  }

  onUpdateForm(formId: string): void {
    console.info('QualLens form update incoming: ' + formId);
    formProvider.updateForm(formId, this.buildData('update'))
      .then(() => {
        console.info('QualLens form update pushed: ' + formId);
      })
      .catch((error: BusinessError) => {
        console.error('QualLens form update failed: ' + JSON.stringify(error));
      });
  }

  onRemoveForm(formId: string): void {
    console.info('QualLens form removed: ' + formId);
  }
}
