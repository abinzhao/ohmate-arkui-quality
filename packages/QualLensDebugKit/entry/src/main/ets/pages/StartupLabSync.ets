import { fileIo } from '@kit.CoreFileKit';
import { hilog } from '@kit.PerformanceAnalysisKit';

/**
 * 启动性能反例：aboutToAppear 内执行同步解析与同步 I/O。
 * 仅供静态规则验证，未注册路由，不参与实际启动。
 */
@Entry
@ComponentV2
struct StartupLabSync {
  aboutToAppear(): void {
    const raw: string = '{"items":[1,2,3]}';
    const parsed: Object = JSON.parse(raw);
    const file = fileIo.openSync('/data/storage/el2/base/files/quallens-startup.json', fileIo.OpenMode.READ_ONLY);
    fileIo.closeSync(file);
    hilog.info(0x0000, 'StartupLab', 'parsed: %{public}s', JSON.stringify(parsed));
  }

  build() {
    Column({ space: 12 }) {
      Text('启动同步工作反例（仅静态分析）').fontSize(16)
    }.width('100%').padding(16)
  }
}
