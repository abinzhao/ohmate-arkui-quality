import { boundedValue as Subject } from '../utils/FaultCases';

@Entry
@Preview({ title: 'boundedValue' })
@ComponentV2
struct QualLens_48c19e873f54 {
  @Local exampleOutput: string = '尚未调用 / Not called';
  @Local exampleRunning: boolean = false;
  private invokeExample(): void {
    if (this.exampleRunning) { return; }
    this.exampleRunning = true;
    this.exampleOutput = '调用中 / Running';
    try {
      const result: number = Subject(1, 1);
      this.exampleOutput = String(result);
    } catch (error) {
      this.exampleOutput = error instanceof Error ? error.message : '调用失败 / Call failed';
    } finally {
      this.exampleRunning = false;
    }
  }
  build() {
    Column({ space: 12 }) {
      Text('QualLens preview · boundedValue')
        .width('100%')
        .fontSize(16)
        .fontWeight(FontWeight.Bold)
        .fontColor('#1F2329')
      Text('Generated example · default data where available')
        .width('100%')
        .fontSize(11)
        .fontColor('#646A73')
      Divider().color('#E5E6EB')
      Text('点击调用真实方法；系统能力可能需要工程 Mock。 / Click to call; system APIs may require project mocks.')
      Button('调用 / Run')
        .id('quallens-example-run')
        .enabled(!this.exampleRunning)
        .onClick((): void => { this.invokeExample(); })
      Text(this.exampleOutput)
        .id('quallens-example-output')
    }
    .width('100%')
    .height('100%')
    .padding(16)
    .backgroundColor('#F7F8FA')
    .alignItems(HorizontalAlign.Start)
  }
}
