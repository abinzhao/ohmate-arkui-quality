import { EagerLabRows as Subject } from '../components/LabExamples';

@Entry
@Preview({ title: 'EagerLabRows' })
@ComponentV2
struct QualLens_e4619ab1652f {
  build() {
    Column({ space: 12 }) {
      Subject()
    }
    .width('100%')
    .padding(16)
    .alignItems(HorizontalAlign.Start)
  }
}
