import { LabMetric as Subject } from '../components/LabExamples';

@Entry
@Preview({ title: 'LabMetric' })
@ComponentV2
struct QualLens_b696f8878444 {
  build() {
    Column({ space: 12 }) {
      Subject()
    }
    .width('100%')
    .padding(16)
    .alignItems(HorizontalAlign.Start)
  }
}
