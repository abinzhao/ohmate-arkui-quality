import { DemoState } from '../DemoState';
import { DemoSession } from '../DemoSession';
import { LAB_CRASH_IDS, LAB_WORK_IDS } from '../utils/FaultCases';
import { LabMetric, EagerLabRows, StableLabRows, RecordingLayoutLab, SerializedLabSummary, FanoutLabSummary, NestedLabLayout } from '../components/LabExamples';
import { ImageDecodeLab, LayoutAnimationLab } from '../components/ResourceLabExamples';
import { LifecycleLabControl, LifecycleStaticExamples } from '../components/LifecycleLabExamples';

const WORK_TITLES: Record<string, string> = {
  'cpu': 'CPU 短时负载', 'allocation': '内存分配与释放', 'serialization': 'JSON 序列化',
  'logging': '日志突发', 'state': '连续状态更新', 'retention': '有界内存保留'
};
const WORK_NOTES: Record<string, string> = {
  'cpu': '最多60ms计算，观察采样和绘制间隔。',
  'allocation': '分配4MiB后解除引用；GC时机由系统决定。',
  'serialization': '500条本地记录序列化20次，观察业务计时。',
  'logging': '输出100条日志，验证缓冲上限、过滤与导出。',
  'state': '约3秒内更新90次，观察状态与帧间隔。',
  'retention': '保留4MiB，3秒后解除引用；也可立即停止。'
};
const CRASH_TITLES: Record<string, string> = {
  'json': '无效 JSON', 'uri': '非法 URI 编码', 'array-length': '负数组长度', 'date': '无效日期',
  'fraction': '小数位越界', 'regex': '无效正则', 'view': 'DataView 越界', 'missing': '空对象读取', 'circular': '循环序列化'
};
const SECTIONS: Record<string, string> = { 'performance': '性能实验', 'components': '组件对照', 'crashes': '崩溃实验' };
const EXAMPLES: Record<string, string> = { 'list': '列表', 'state': '状态与层级', 'resource': '图片与动画', 'lifecycle': '生命周期' };
const WORK_TITLES_EN: Record<string, string> = {
  'cpu': 'Short CPU load', 'allocation': 'Allocate and release memory', 'serialization': 'JSON serialization',
  'logging': 'Log burst', 'state': 'Repeated state updates', 'retention': 'Limited memory retention'
};
const WORK_NOTES_EN: Record<string, string> = {
  'cpu': 'Compute for up to 60 ms. Observe sampling and frame timing.',
  'allocation': 'Allocate 4 MiB and drop references. The system decides when to reclaim memory.',
  'serialization': 'Serialize 500 local records 20 times and observe the duration.',
  'logging': 'Write 100 log entries to check the buffer limit, filtering and export.',
  'state': 'Update state 90 times in about 3 seconds and observe frame timing.',
  'retention': 'Hold 4 MiB for 3 seconds, or stop to release it sooner.'
};
const CRASH_TITLES_EN: Record<string, string> = {
  'json': 'Invalid JSON', 'uri': 'Invalid URI encoding', 'array-length': 'Negative array length', 'date': 'Invalid date',
  'fraction': 'Fraction digits out of range', 'regex': 'Invalid regular expression', 'view': 'DataView out of bounds',
  'missing': 'Read a missing object', 'circular': 'Serialize a circular object'
};
const SECTIONS_EN: Record<string, string> = { 'performance': 'Performance', 'components': 'Components', 'crashes': 'Crash tests' };
const EXAMPLES_EN: Record<string, string> = { 'list': 'Lists', 'state': 'State and layout', 'resource': 'Images and animation',
  'lifecycle': 'Lifecycle' };

@ComponentV2
export struct FaultLab {
  @Param state: DemoState = new DemoState();
  @Param session: DemoSession | undefined = undefined;
  @Local section: string = 'performance';
  @Local example: string = 'list';
  aboutToDisappear(): void { this.session?.stopLab(); }
  private text(chinese: string, english: string): string { return this.state.english ? english : chinese; }
  private resultLabel(): string {
    if (!this.state.labStatus) { return this.text('尚未运行', 'Not run'); }
    const kind = this.state.labResultKind;
    const title = kind === 'main-thread-block' ? this.text('主线程阻塞', 'Main thread blocked') :
      this.text(WORK_TITLES[kind] ?? '实验已完成', WORK_TITLES_EN[kind] ?? 'Experiment finished');
    return title + ' · ' + this.state.labStatus;
  }
  @Builder
  private caption(value: string) {
    Text(value).fontSize(14).lineHeight(22).fontColor($r('sys.color.font_secondary')).width('100%')
  }
  @Builder
  private performance() {
    Column({ space: 12 }) {
      LabMetric({ label: this.text('最近实验', 'Latest experiment'), value: this.resultLabel() })
      Text(this.text('观察值：', 'Observed value: ') + String(this.state.labTick)).fontSize(14).id('lab-tick')
      if (this.state.labRunning) {
        LoadingProgress().width(24).height(24)
      }
      Button(this.text('停止并释放', 'Stop and release')).id('lab-stop').constraintSize({ minHeight: 48 })
        .onClick(() => this.session?.stopLab())
    }.width('100%').padding(16).alignItems(HorizontalAlign.Start)
      .backgroundColor($r('sys.color.comp_background_primary')).borderRadius(16)
    ForEach(LAB_WORK_IDS, (id: string) => {
      Column({ space: 8 }) {
        Text(this.text(WORK_TITLES[id], WORK_TITLES_EN[id])).fontSize(18).fontWeight(FontWeight.Medium)
        this.caption(this.text(WORK_NOTES[id], WORK_NOTES_EN[id]))
        Button(this.text('运行实验', 'Run experiment')).id('lab-work-' + id).constraintSize({ minHeight: 48 })
          .enabled(this.state.enabled && !this.state.labRunning).onClick(() => this.session?.runLab(id))
      }.width('100%').padding(16).alignItems(HorizontalAlign.Start)
        .backgroundColor($r('sys.color.comp_background_primary')).borderRadius(16)
    }, (id: string) => id)
  }
  @Builder
  private components() {
    Flex({ wrap: FlexWrap.Wrap }) {
      ForEach(['list', 'state', 'resource', 'lifecycle'], (id: string) => {
        Button(this.text(EXAMPLES[id], EXAMPLES_EN[id])).constraintSize({ minHeight: 48, maxWidth: '100%' }).id('lab-example-' + id)
          .backgroundColor(this.example === id ? $r('sys.color.background_emphasize') : $r('sys.color.comp_background_tertiary'))
          .fontColor(this.example === id ? Color.White : $r('sys.color.font_primary'))
          .margin({ right: 8, bottom: 8 }).onClick(() => { this.example = id; })
      }, (id: string) => id)
    }.width('100%')
    Column({ space: 20 }) {
      if (this.example === 'list') {
        this.caption(this.text('风险：80项全量创建，JSON作为key。', 'Risk: eager 80-item list with JSON keys.'))
        EagerLabRows()
        this.caption(this.text('正常对照：同样 80 项，按可见区域渲染，使用稳定 ID。', 'Control: same 80 items, virtualized with stable IDs.'))
        StableLabRows()
      } else if (this.example === 'state') {
        this.caption(this.text('渲染时序列化、状态扇出、过深布局；使用IDE定位相应源码。', 'Serialization, state fanout and nested layout samples.'))
        RecordingLayoutLab({ english: this.state.english })
        SerializedLabSummary()
        FanoutLabSummary()
        NestedLabLayout()
      } else if (this.example === 'resource') {
        ImageDecodeLab()
        LayoutAnimationLab()
      } else {
        LifecycleLabControl()
        LifecycleStaticExamples()
      }
    }.width('100%').padding(16).alignItems(HorizontalAlign.Start)
      .backgroundColor($r('sys.color.comp_background_primary')).borderRadius(16)
  }
  @Builder
  private crashes() {
    this.caption(this.text('选择后仍须系统弹窗确认。先保存标记，再触发崩溃；重启后到「轨迹与问题」查看实际系统事件。',
      'Confirm before triggering. A marker is saved first. Reopen and inspect Timeline for actual system events.'))
    Button(this.text('阻塞主线程 7 秒（生成系统 Freeze 日志）', 'Block main thread 7s (system freeze log)'))
      .id('lab-freeze-block').constraintSize({ minHeight: 48 })
      .enabled(this.state.enabled && !this.state.labRunning)
      .onClick(() => this.session?.blockMainThread())
    Button(this.text('延迟触发主线程判活超时', 'Trigger delayed main-thread watchdog'))
      .id('lab-freeze-watchdog').constraintSize({ minHeight: 48 })
      .enabled(this.state.enabled && !this.state.labRunning)
      .onClick(() => {
        // Return from the input callback before blocking so the watchdog can be observed separately.
        setTimeout(() => this.session?.blockMainThread('watchdog'), 1500);
      })
    Button(this.text('阻塞主线程 15 秒（延迟故障验收）', 'Block main thread 15s (delayed fault verification)'))
      .id('lab-freeze-exit').constraintSize({ minHeight: 48 })
      .enabled(this.state.enabled && !this.state.labRunning)
      .onClick(() => this.session?.blockMainThread('exit-check'))
    ForEach(LAB_CRASH_IDS, (id: string) => {
      Row({ space: 12 }) {
        Column({ space: 4 }) {
          Text(this.text(CRASH_TITLES[id], CRASH_TITLES_EN[id])).fontSize(16).fontWeight(FontWeight.Medium)
        }.layoutWeight(1).alignItems(HorizontalAlign.Start)
        Button(this.text('选择', 'Select')).id('lab-crash-' + id).constraintSize({ minHeight: 48 })
          .enabled(this.state.enabled && !this.state.labRunning).onClick(() => this.session?.requestCrash(id))
      }.width('100%').padding(16).backgroundColor($r('sys.color.comp_background_primary')).borderRadius(16)
    }, (id: string) => id)
  }
  build() {
    Scroll() {
      Column({ space: 16 }) {
        this.caption(this.text('内部开发样本：用同一工程连接IDE扫描、Preview和设备现场。静态提示、运行数据与独立验收分别记录。',
          'Development samples connect IDE scanning, Preview and device evidence. These are not independent acceptance cases.'))
        this.caption(this.state.enabled ? this.text('调试采集已启用', 'Collection enabled') : this.text('请返回首页启用调试采集', 'Enable collection on the home page'))
        Flex({ wrap: FlexWrap.Wrap }) {
          ForEach(['performance', 'components', 'crashes'], (id: string) => {
            Button(this.text(SECTIONS[id], SECTIONS_EN[id])).id('lab-section-' + id)
              .constraintSize({ minHeight: 48, maxWidth: '100%' })
              .backgroundColor(this.section === id ? $r('sys.color.background_emphasize') : $r('sys.color.comp_background_tertiary'))
              .fontColor(this.section === id ? Color.White : $r('sys.color.font_primary'))
              .margin({ right: 8, bottom: 8 })
              .onClick(() => { this.session?.stopLab(); this.section = id; })
          }, (id: string) => id)
        }.width('100%')
        if (this.section === 'performance') { this.performance() }
        else if (this.section === 'components') { this.components() }
        else { this.crashes() }
      }.width('100%').alignItems(HorizontalAlign.Start).padding(16)
    }.width('100%').height('100%').align(Alignment.TopStart).scrollBar(BarState.Auto).id('lab-scroll')
      .backgroundColor($r('sys.color.background_secondary'))
  }
}
