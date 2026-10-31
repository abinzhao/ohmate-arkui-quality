import test from 'node:test';
import assert from 'node:assert/strict';
import { scan } from '../packages/core/src/index.js';
import { contentHash, applyEdits } from '../packages/contracts/src/index.js';
import './quality.test.js';
import { discoverParser } from '../packages/core/src/parser.js';

test('实际SDK解析器配套Builder、LocalBuilder、Styles和HDS组件语法，保留非法语法诊断', () => {
  const parser = discoverParser();
  const ast = parser.parse('Panel.ets', `import { HdsNavigation, HdsNavDestination } from '@kit.UIDesignKit';
@Styles function card() { .width('100%').borderRadius(16) }
@ComponentV2 struct Panel {
 @Builder section() { HdsNavDestination() { Column() { Text('nested') } }.titleBar({}) }
 @LocalBuilder local() { Row() { Text('local') } }
 build() { HdsNavigation() { this.local() }.navDestination(this.section) }
}`);
  assert.deepEqual(ast.parseDiagnostics, []);
  assert.ok(parser.parse('Broken.ets', '@ComponentV2 struct A { build( {').parseDiagnostics.length);
});

const source = (text: string) => ({ file: 'entry/src/main/ets/pages/Index.ets', text, revision: '1', contentHash: contentHash(text) });
const ui = (body: string) => `@ComponentV2\nstruct Sample {\n build() {\n Column() {\n ${body}\n }\n }\n}`;
test('官方 AST 识别连续相同字面量属性，提供可安全应用的编辑', async () => {
  const text = ui(`Text('中文😀')\n.width('100%')\n.width('100%')`);
  const run = await scan({ projectRoot: process.cwd(), files: [source(text)] });
  assert.equal(run.status, 'completed');
  const f = run.findings.find(f => f.ruleId === 'ARKUI-DUPLICATE-ATTRIBUTE');
  assert.ok(f?.fixPlan);
  assert.equal(text.slice(f.range.start, f.range.end), ".width('100%')");
  const fixed = applyEdits(text, '1', f.fixPlan);
  assert.equal((await scan({ projectRoot: process.cwd(), files: [source(fixed)] })).findings.length, 0);
});
test('注释、字符串、用户方法和非相邻属性不提供自动修复', async () => {
  for (const text of [
    ui(`Text(".width('100%').width('100%')")\n// .width('1').width('1')`),
    ui(`Text('ok').width(this.size()).width(this.size())`),
    ui(`Text('ok').width('100%').height(40).width('100%')`),
    `class Business { width(v: number): Business { return this; } }\nconst b = new Business();\nb.width(1).width(1);`
  ]) assert.equal((await scan({ projectRoot: process.cwd(), files: [source(text)] })).findings.length, 0);
});
test('结构深度按组件树计算，注释和条件块不充当组件', async () => {
  const deep = ui(`Row() {\n Stack() {\n Column() {\n Row() {\n Column() {\n Text('deep')\n }\n }\n }\n }\n }`);
  const run = await scan({ projectRoot: process.cwd(), files: [source(deep)], maxDepth: 4 });
  assert.ok(run.findings.some(f => f.ruleId === 'ARKUI-NESTING-DEPTH'));
  const shallow = ui(`if (true) {\n Text('Column Row Stack')\n }`);
  assert.equal((await scan({ projectRoot: process.cwd(), files: [source(shallow)], maxDepth: 4 })).findings.length, 0);
});
test('状态写入只能关联当前struct的真实装饰字段，事件回调不算build直接写入', async () => {
  const text = `@ComponentV2\nstruct Sample {\n @Local count: number = 0;\n build() {\n Column() {\n Text(this.count.toString()).onClick(() => { this.count += 1; })\n }\n }\n update(): void { this.count = this.count; }\n}`;
  assert.ok((await scan({ projectRoot: process.cwd(), files: [source(text)] })).findings.some(f => f.ruleId === 'ARKUI-STATE-SELF-ASSIGN'));
  const valid = text.replace('this.count = this.count;', 'this.count += 1;');
  assert.equal((await scan({ projectRoot: process.cwd(), files: [source(valid)] })).findings.length, 0);
});
test('非法语法和错误文本身份不被当成无问题通过', async () => {
  assert.equal((await scan({ projectRoot: process.cwd(), files: [source('@ComponentV2\nstruct Broken { build( {')] })).status, 'incomplete');
  await assert.rejects(scan({ projectRoot: process.cwd(), files: [{ ...source(ui("Text('x')")), contentHash: 'bad' }] }), /HASH/);
});
test('API26材质仅关联真实组件；旧target即使有运行时保护仍需要升级编译SDK', async () => {
  const text = ui("Select([{ value: 'one' }]).menuSystemMaterial(undefined)");
  assert.ok((await scan({ projectRoot: process.cwd(), files: [source(text)], targetApi: 20 }))
    .findings.some(f => f.ruleId === 'ARKUI-API-VERSION'));
  assert.equal((await scan({ projectRoot: process.cwd(), files: [source(text)], targetApi: 26 })).findings.length, 0);
  const business = 'class Menu { menuSystemMaterial(value: number): void {} }\nnew Menu().menuSystemMaterial(1);';
  assert.equal((await scan({ projectRoot: process.cwd(), files: [source(business)], targetApi: 20 })).findings.length, 0);
  const guarded = ui("if (deviceInfo.sdkApiVersion >= 26) {\n Select([{ value: 'one' }]).menuSystemMaterial(undefined)\n }");
  assert.ok((await scan({ projectRoot: process.cwd(), files: [source(guarded)], targetApi: 20 })).findings
    .some(f => f.ruleId === 'ARKUI-API-VERSION'));
});
test('TabContent材质生效边界及自定义组件复杂度有明确建议', async () => {
  const text = ui("TabContent() {\n Text('item')\n }.systemMaterial(undefined)");
  assert.ok((await scan({ projectRoot: process.cwd(), files: [source(text)], targetApi: 26 })).findings
    .some(f => f.ruleId === 'ARKUI-MATERIAL-TABCONTENT'));
  const complex = ui("MyCard() {\n Text('a')\n Text('b')\n }");
  assert.ok((await scan({ projectRoot: process.cwd(), files: [source(complex)], maxBuildComponents: 2 })).findings
    .some(f => f.ruleId === 'ARKUI-BUILD-COMPLEXITY'));
});
test('整体复制仅在已消费装饰状态中提示；不同this作用域不能误报', async () => {
  const text = `@ComponentV2\nstruct Sample {\n @Local items: number[] = [];\n build() {\n Text(this.items.length.toString())\n }\n update(): void { this.items = [...this.items]; }\n}`;
  assert.ok((await scan({ projectRoot: process.cwd(), files: [source(text)] })).findings.some(f => f.ruleId === 'ARKUI-STATE-COPY-ONLY'));
  const unused = text.replace('Text(this.items.length.toString())', "Text('none')");
  assert.equal((await scan({ projectRoot: process.cwd(), files: [source(unused)] })).findings.length, 0);
  const otherThis = text.replace('this.items = [...this.items];', 'const callback = function(): void { this.items = this.items; };');
  assert.equal((await scan({ projectRoot: process.cwd(), files: [source(otherThis)] })).findings.length, 0);
});
