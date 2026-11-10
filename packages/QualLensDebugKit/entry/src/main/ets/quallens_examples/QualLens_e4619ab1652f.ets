import { EagerLabRows as Subject } from '../components/LabExamples';

@Entry
@Preview({ title: 'EagerLabRows' })
@ComponentV2
struct QualLens_e4619ab1652f {
  build() {
    Column({ space: 12 }) {
      Text('QualLens preview · EagerLabRows')
        .width('100%')
        .fontSize(16)
        .fontWeight(FontWeight.Bold)
        .fontColor('#1F2329')
      Text('Generated example · default data where available')
        .width('100%')
        .fontSize(11)
        .fontColor('#646A73')
      Divider().color('#E5E6EB')
      Subject()
    }
    .width('100%')
    .height('100%')
    .padding(16)
    .backgroundColor('#F7F8FA')
    .alignItems(HorizontalAlign.Start)
  }
}
