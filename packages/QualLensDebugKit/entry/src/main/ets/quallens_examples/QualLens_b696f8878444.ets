import { LabMetric as Subject } from '../components/LabExamples';

@Entry
@Preview({ title: 'LabMetric' })
@ComponentV2
struct QualLens_b696f8878444 {
  build() {
    Column({ space: 12 }) {
      Text('QualLens preview · LabMetric')
        .width('100%')
        .fontSize(16)
        .fontWeight(FontWeight.Bold)
        .fontColor('#1F2329')
      Text('Generated example · default data where available')
        .width('100%')
        .fontSize(11)
        .fontColor('#646A73')
      Divider().color('#E5E6EB')
      Subject({ label: 'QualLens example', value: 'QualLens example' })
    }
    .width('100%')
    .height('100%')
    .padding(16)
    .backgroundColor('#F7F8FA')
    .alignItems(HorizontalAlign.Start)
  }
}
