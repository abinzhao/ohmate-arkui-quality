/** Values are already projected by the caller, including any required masking. */
@ComponentV2
export struct DebugReadout {
  @Param label: string = '';
  @Param value: string = '';
  @Param code: boolean = false;

  build() {
    Column({ space: 4 }) {
      Text(this.label).fontSize(12).fontWeight(FontWeight.Medium).fontColor($r('sys.color.font_secondary'))
        .width('100%').wordBreak(WordBreak.BREAK_ALL).copyOption(CopyOptions.LocalDevice)
      Text(this.value || '—').fontSize(14).fontColor($r('sys.color.font_primary'))
        .width('100%').wordBreak(WordBreak.BREAK_ALL)
        .fontFamily(this.code ? 'monospace' : 'HarmonyOS Sans').copyOption(CopyOptions.LocalDevice)
        .accessibilityText(this.value || '无值')
    }.width('100%').constraintSize({ minHeight: 44 }).padding({ top: 6, bottom: 6 })
      .alignItems(HorizontalAlign.Start)
  }
}
