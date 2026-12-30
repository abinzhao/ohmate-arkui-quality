import { LabItem, createLabItems } from '../utils/FaultCases';

/** 正常对照：系统色资源与简单参数，示例不自动执行实验。 */
@ComponentV2
export struct LabMetric {
  @Param label: string = 'Duration';
  @Param value: string = '0 ms';
  build() {
    Column({ space: 4 }) {
      Text(this.label).fontSize(13).fontColor($r('sys.color.font_secondary'))
      Text(this.value).fontSize(18).id('lab-metric-value')
    }.alignItems(HorizontalAlign.Start).width('100%')
  }
}

/** 风险示例：有界80项全量列表和JSON key；用于静态扫描与设备对照。 */
@ComponentV2
export struct EagerLabRows {
  @Local items: LabItem[] = createLabItems(80);
  build() {
    List() {
      ForEach(this.items, (item: LabItem) => {
        ListItem() { Text(item.title).padding(12) }
      }, (item: LabItem) => JSON.stringify(item))
    }.height(220).width('100%')
  }
}

/** 正常对照：用与风险列表相同的80条数据，采用虚拟化与稳定业务ID。 */
@ComponentV2
export struct StableLabRows {
  @Local items: LabItem[] = createLabItems(80);
  build() {
    List() {
      Repeat(this.items)
        .each((row: RepeatItem<LabItem>) => {
          ListItem() { Text(row.item.title).padding(12) }
        })
        .key((item: LabItem) => item.id)
        .virtualScroll({ totalCount: this.items.length })
    }.height(220).width('100%').id('lab-virtual-rows')
  }
}

/** 录制用的局部修复样本：去掉重复宽度后，布局保持原样。 */
@ComponentV2
export struct RecordingLayoutLab {
  @Param english: boolean = false;
  build() {
    Column() {
      Text(this.english ? 'Layout quick-fix sample' : '布局快速修复样本')
        .fontSize(16).fontColor($r('sys.color.font_primary'))
    }
    .width('100%')
    .width('100%')
    .alignItems(HorizontalAlign.Start)
    .id('lab-recording-layout')
  }
}

/** 风险示例：每次渲染直接序列化数组，数据最多20项。 */
@ComponentV2
export struct SerializedLabSummary {
  @Local items: LabItem[] = createLabItems(20);
  build() {
    Text(JSON.stringify(this.items)).maxLines(3).fontSize(12)
  }
}

/** 风险示例：单个状态被10个独立Text消费，阈值只表示内部审查策略。 */
@ComponentV2
export struct FanoutLabSummary {
  @Local count: number = 0;
  build() {
    Column({ space: 4 }) {
      Button('Update fanout').constraintSize({ minHeight: 44 }).onClick(() => { this.count++; })
      Text(String(this.count))
      Text(String(this.count))
      Text(String(this.count))
      Text(String(this.count))
      Text(String(this.count))
      Text(String(this.count))
      Text(String(this.count))
      Text(String(this.count))
      Text(String(this.count))
      Text(String(this.count))
    }.width('100%')
  }
}

/** 风险示例：布局层次超过默认审查阈值，实际帧成本须设备测量。 */
@ComponentV2
export struct NestedLabLayout {
  build() {
    Column() { Row() { Column() { Row() { Column() { Row() {
      Column() { Row() { Column() { Row() { Column() { Row() {
        Text('Nested layout')
      } } } } } }
    } } } } } }.width('100%')
  }
}

/** 官方 Lint 阳性：只有 build 的无状态叶组件。仅用于静态对照，不挂载。 */
@ComponentV2
export struct OfficialLintLeaf {
  build() {
    Text('Lint control')
  }
}
