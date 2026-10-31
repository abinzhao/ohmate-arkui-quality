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

/** 正常对照：固定少量项目采用稳定业务ID。 */
@ComponentV2
export struct StableLabRows {
  build() {
    List() {
      ForEach(['one', 'two', 'three'], (item: string) => {
        ListItem() { Text(item).padding(12) }
      }, (item: string) => item)
    }.height(180).width('100%')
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
