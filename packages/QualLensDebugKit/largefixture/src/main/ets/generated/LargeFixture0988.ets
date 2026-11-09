/* 自动生成的 QualLens 大型验证夹具；由 scripts/generate-large-fixture.mjs 生成，不要手工编辑。 */
@ComponentV2
struct LargeFixture0988 {
  @Local total: number = 0;

  build() {
    Column() {
      Text(String(this.heavy(988)))
    }
  }

  private heavy(seed: number): number {
    let total = seed;
    for (let i = 0; i < 10000; i++) { total += i; }
    return total;
  }
}
