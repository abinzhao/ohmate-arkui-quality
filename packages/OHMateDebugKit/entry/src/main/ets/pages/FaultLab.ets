import { DemoState } from '../DemoState';
import { DemoSession } from '../DemoSession';
import { LAB_CRASH_IDS, LAB_WORK_IDS } from '../utils/FaultCases';
import { LabMetric, EagerLabRows, StableLabRows, SerializedLabSummary, FanoutLabSummary, NestedLabLayout } from '../components/LabExamples';

@ComponentV2
export struct FaultLab {
  @Param state: DemoState = new DemoState();
  @Param session: DemoSession | undefined = undefined;
  @Local showRisks: boolean = false;
  aboutToDisappear(): void { this.session?.stopLab(); }
  private text(chinese: string, english: string): string { return this.state.english ? english : chinese; }
  build() {
    Scroll() {
      Column({ space: 16 }) {
        Text(this.text('开发故障实验', 'Development fault lab')).fontSize(24).fontWeight(FontWeight.Bold)
        Text(this.text('内部开发样本。静态风险、运行性能与独立验收分别统计；实验不会自动启动。',
          'Development samples. Static risk, runtime performance and independent evaluation are measured separately.'))
          .fontColor($r('sys.color.font_secondary')).fontSize(14)
        Text(this.state.enabled ? this.text('采集已启用', 'Collection enabled') : this.text('请返回首页启用采集', 'Enable collection on the home page'))
        LabMetric({ label: this.text('实验结果', 'Result'), value: this.state.labStatus || '—' })
        Text(String(this.state.labTick)).id('lab-tick')
        Text(this.text('性能：60ms CPU / 4MiB内存 / 20次序列化 / 100条日志 / 3秒状态更新。',
          'Performance: 60ms CPU / 4MiB memory / 20 serializations / 100 logs / 3s state updates.')).fontSize(13)
        Flex({ wrap: FlexWrap.Wrap }) {
          ForEach(LAB_WORK_IDS, (id: string) => {
            Button(id).id('lab-work-' + id).constraintSize({ minHeight: 44 }).margin({ right: 8, bottom: 8 })
              .enabled(this.state.enabled && !this.state.labRunning).onClick(() => this.session?.runLab(id))
          }, (id: string) => id)
        }
        Button(this.text('停止并释放', 'Stop and release')).id('lab-stop').constraintSize({ minHeight: 44 })
          .onClick(() => { this.session?.stopLab(); this.showRisks = false; })
        Button(this.showRisks ? this.text('关闭风险组件', 'Hide risk components') : this.text('展开风险与正常对照', 'Show risks and controls'))
          .id('lab-show-risks').constraintSize({ minHeight: 44 }).onClick(() => { this.showRisks = !this.showRisks; })
        if (this.showRisks) {
          Text(this.text('全量列表与稳定键对照', 'Eager list and stable key control'))
          EagerLabRows()
          StableLabRows()
          SerializedLabSummary()
          FanoutLabSummary()
          NestedLabLayout()
        }
        Text(this.text('崩溃：确认后先保存标记，再从独立事件触发。重启后查看系统Crash。',
          'Crash: confirm, persist a marker, then trigger in a separate event. Reopen to inspect the system crash.')).fontSize(14)
        Flex({ wrap: FlexWrap.Wrap }) {
          ForEach(LAB_CRASH_IDS, (id: string) => {
            Button(id).id('lab-crash-' + id).constraintSize({ minHeight: 44 }).margin({ right: 8, bottom: 8 })
              .enabled(this.state.enabled && !this.state.labRunning).onClick(() => this.session?.requestCrash(id))
          }, (id: string) => id)
        }
      }.width('100%').alignItems(HorizontalAlign.Start).padding(20)
    }.width('100%').height('100%').id('lab-scroll')
  }
}
