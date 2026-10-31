import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { docs } from '../packages/core/src/index.js';
import { renderDocsHtml, renderDocsMarkdown, type DocsData, type DocsInput } from '../packages/core/src/docs.js';
import { contentHash } from '../packages/contracts/src/index.js';

const snapshot = (file: string, text: string) => ({ file, text, revision: 'disk:1', contentHash: contentHash(text) });
test('对象返回与类数组生成真实调用，空数组不臆造类实例或导入私有类型', async () => {
  const run = await docs({ projectRoot: process.cwd(), files: [
    snapshot('entry/src/main/ets/utils/items.ets', `class Item { id: string = ''; }
export function parse(text: string): Object { return JSON.parse(text) as Object; }
export function items(count: number): Item[] { return []; }
export function encode(value: Item[]): string { return JSON.stringify(value); }`)
  ] });
  const data = run.data as DocsData;
  assert.equal(run.status, 'completed');
  assert.equal(data.examples.length, 3);
  assert.ok(data.examples.every(e => e.status === 'unverified'));
  assert.ok(data.examples.some(e => e.text.includes('const result = Subject(1)')));
  assert.ok(data.examples.some(e => e.text.includes('Subject([])')));
  assert.ok(data.examples.some(e => e.text.includes('const result = Subject(\'OHMate example\')')));
  assert.ok(data.examples.every(e => !e.text.includes('new Item') && !e.text.includes('result: Item')));
});
test('方法示例通过按钮调用真实导出并显示返回值，异步错误有可见结果', async () => {
  const run = await docs({ projectRoot: process.cwd(), files: [
    snapshot('entry/src/main/ets/utils/math.ets', `export function add(a: number, b: number): number { return a + b; }
export async function echo(value: string): Promise<string> { return value; }
export function complexResult(): Opaque { throw new Error('unsupported'); }`)
  ] });
  const data = run.data as DocsData;
  const sample = (name: string) => data.examples.find(e => e.symbolId === data.symbols.find(s => s.name === name)!.id)!;
  assert.match(sample('add').text, /const result: number = Subject\(1, 1\)/);
  assert.match(sample('add').text, /this\.exampleOutput = String\(result\)/);
  assert.match(sample('add').text, /\.onClick\(\(\): void => \{ this\.invokeExample\(\); \}\)/);
  assert.match(sample('add').text, /Text\(this\.exampleOutput\)/);
  assert.doesNotMatch(sample('add').text, /aboutToAppear|verifyContract/);
  assert.match(sample('echo').text, /const result: string = await Subject/);
  assert.match(sample('echo').text, /catch \(error\)/);
  assert.equal(sample('complexResult').status, 'unsupported');
  assert.match(sample('complexResult').reason!, /返回类型/);
});
test('组件提取参数默认事件和插槽，同名声明保留路径身份，未导出组件保留说明', async () => {
  const text = `/** 一个公开组件 <script>bad</script> */
@ComponentV2
export struct Card {
 @Param label: string = 'Title';
 @Param count: number = 1;
 @Event onPick: (value: string) => void = (value: string): void => {};
 @BuilderParam content: () => void;
 private hidden: number = 0;
 build() { Column() { Text(this.label) } }
}
@ComponentV2
struct Internal { build() { Text('hidden') } }`;
  const run = await docs({ projectRoot: process.cwd(), files: [
    snapshot('entry/src/main/ets/components/Card.ets', text),
    snapshot('features/cards/src/main/ets/components/Card.ets', text)] });
  assert.equal(run.status, 'incomplete');
  const data = run.data as { symbols: any[]; html: string; examples: any[] };
  assert.equal(data.symbols.length, 4);
  assert.notEqual(data.symbols[0].id, data.symbols[2].id);
  assert.equal(data.symbols[0].parameters.find((p: any) => p.name === 'count').defaultValue, '1');
  assert.ok(data.symbols[0].parameters.some((p: any) => p.role === 'event'));
  assert.ok(data.symbols[0].parameters.some((p: any) => p.role === 'slot'));
  assert.ok(!data.symbols[0].parameters.some((p: any) => p.name === 'hidden'));
  assert.ok(!data.html.includes('<script>bad</script>'));
  assert.ok(!/https?:\/\/|<script|<link|<iframe/.test(data.html));
  assert.equal(data.examples[0].status, 'unverified');
  assert.match(data.examples[0].text, /import \{ Card as Subject \} from '\.\.\/components\/Card'/);
  const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(data.examples[0].file),
    /from '([^']+)'/.exec(data.examples[0].text)![1] + '.ets'));
  assert.equal(resolved, data.symbols[0].file);
});
test('导出函数与公开类方法被提取，非公开方法排除；不支持示例不能静默遗漏', async () => {
  const run = await docs({ projectRoot: process.cwd(), files: [
    snapshot('entry/src/main/ets/utils/math.ets', `export function add(a: number, b: number = 2): number { return a + b; }
export class Maths { static sum(a: number, b: number): number { return a+b; } private secret(): void {} }
function hidden(): void {}
export function complex(value: Opaque): void {}`),
    snapshot('entry/src/main/ets/components/Broken.ets', '@ComponentV2\nexport struct Broken { build( {')] });
  const data = run.data as { symbols: any[]; examples: any[] };
  assert.ok(data.symbols.some(s => s.name === 'add'));
  assert.ok(data.symbols.some(s => s.name === 'Maths.sum'));
  assert.ok(!data.symbols.some(s => s.name.includes('secret') || s.name === 'hidden'));
  assert.ok(data.examples.some(s => s.status === 'unsupported' && s.reason.includes('Opaque')));
  assert.equal(run.status, 'incomplete');
  assert.ok(run.errors.some(e => e.includes('Broken.ets')));
});

test('箭头函数、默认导出与具名再导出都保留真实公开契约', async () => {
  const run = await docs({ projectRoot: process.cwd(), files: [
    snapshot('entry/src/main/ets/utils/arrows.ets', `/** 求和 */
export const add = (a: number, b: number = 2): number => a + b;
const local = (value: string): string => value;
export { local as format };
export default function scale(value: number): number { return value * 2; }`),
    snapshot('entry/src/main/ets/components/Default.ets', `@ComponentV2
export default struct DefaultCard { @Param label: string = 'Title'; build() { Text(this.label) } }`)
  ] });
  const data = run.data as { symbols: any[]; examples: any[]; html: string };
  assert.deepEqual(data.symbols.map(s => s.name).sort(), ['DefaultCard', 'add', 'scale', 'format'].sort());
  assert.equal(data.symbols.find(s => s.name === 'add').parameters[1].defaultValue, '2');
  assert.ok(data.examples.find(s => s.symbolId === data.symbols.find(s => s.name === 'scale').id).text.includes('import Subject'));
  assert.match(data.html, /<nav[\s>]/);
  assert.match(data.html, /href="#/);
  assert.match(data.html, /组件/);
  assert.match(data.html, /工具方法/);
  assert.ok(!/<script|<iframe|<link|\son\w+\s*=/i.test(data.html));
});

test('无安全示例的组件和方法仍可阅读，空库包含生成提示', async () => {
  const run = await docs({ projectRoot: process.cwd(), files: [
    snapshot('entry/src/main/ets/components/Internal.ets', '@ComponentV2\nstruct Internal { build() { Text("private") } }'),
    snapshot('entry/src/main/ets/utils/generic.ets', 'export function identity<T>(value: T): T { return value; }')
  ] });
  const data = run.data as { symbols: any[]; examples: any[]; html: string };
  assert.ok(data.symbols.some(s => s.name === 'Internal'));
  assert.ok(data.symbols.some(s => s.name === 'identity'));
  assert.ok(data.examples.some(e => e.status === 'unsupported'));
  const empty = await docs({ projectRoot: process.cwd(), files: [] });
  assert.match((empty.data as { html: string }).html, /尚无组件文档/);
});

test('工具对象、函数表达式和类字段函数保留契约与正确的调用路径', async () => {
  const run = await docs({ projectRoot: process.cwd(), files: [
    snapshot('entry/src/main/ets/utils/forms.ts', `export const echo = function(value: string): string { return value; };
export const Tools = {
 normalize(value: string): string { return value.trim(); },
 format: (value: number): string => String(value),
 nested: { double(value: number): number { return value * 2; } }
};
export class Service { parse = (value: string): string => value; private hidden = (): void => {}; }`)
  ] });
  const data = run.data as { symbols: any[]; examples: any[] };
  assert.deepEqual(data.symbols.map(s => s.name).sort(), ['echo', 'Tools.normalize', 'Tools.format', 'Tools.nested.double', 'Service.parse'].sort());
  const sample = (name: string) => data.examples.find(e => e.symbolId === data.symbols.find(s => s.name === name).id).text;
  assert.match(sample('Tools.nested.double'), /Subject\.nested\.double\(1\)/);
  assert.match(sample('Service.parse'), /subject\.parse/);
});

test('文档默认中文，显式中文共享身份，旧数据无 locale 仍可渲染', async () => {
  const input = { projectRoot: process.cwd(), files: [
    snapshot('utils/format.ts', 'export function format(value: string): string { return value; }')
  ] };
  const run = await docs(input);
  const explicit = await docs({ ...input, locale: 'zh-CN' });
  const data = run.data as DocsData;
  assert.equal(data.locale, 'zh-CN');
  assert.equal(run.inputHash, explicit.inputHash);
  assert.equal(data.html, (explicit.data as DocsData).html);
  assert.equal(data.markdown, (explicit.data as DocsData).markdown);
  assert.match(data.html, /<html lang="zh-CN">/);
  assert.match(data.html, /aria-label="文档目录"/);
  assert.match(data.html, /<th>名称<\/th><th>类型<\/th><th>角色<\/th>/);
  assert.match(data.markdown!, /^# 公开组件与工具契约/);
  delete data.locale;
  assert.equal(renderDocsHtml(run), data.html);
  assert.equal(renderDocsMarkdown(run), data.markdown);
});

test('英文文档本地化目录与参数标签，保留中文描述、源码契约和示例原因', async () => {
  const source = `/** 中文组件用途：完成 / 参数 / 完整性 */
@ComponentV2
export struct Card {
 @Param label: string = '中文默认值';
 @Param enabled: boolean;
 @Event onPick: (value: string) => void = (value: string): void => {};
 @BuilderParam content: () => void;
 build() { Column() { Text(this.label) } }
}`;
  const input = { projectRoot: process.cwd(), files: [
    snapshot('components/Card.ets', source),
    snapshot('utils/identity.ts', '/** 保留泛型源码说明 */\nexport function identity<T>(value: T): T { return value; }')
  ] };
  const chinese = await docs(input);
  const english = await docs({ ...input, locale: 'en' });
  const zh = chinese.data as DocsData, en = english.data as DocsData;
  assert.equal(en.locale, 'en');
  assert.notEqual(english.inputHash, chinese.inputHash);
  assert.deepEqual(en.symbols, zh.symbols);
  assert.deepEqual(en.examples.map(({ text, reason }) => ({ text, reason })),
    zh.examples.map(({ text, reason }) => ({ text, reason })));
  assert.deepEqual(english.missing, chinese.missing);
  assert.equal(input.files[0].text, source);
  assert.equal(english.evidence[0].inputHash, english.inputHash);
  assert.ok(en.examples.every(sample => sample.inputHash === english.inputHash));
  assert.match(en.html, /<html lang="en">/);
  assert.match(en.html, /<title>OHMate · Component and Utility Docs<\/title>/);
  assert.match(en.html, /aria-label="Documentation navigation"/);
  assert.match(en.html, /href="#overview">Overview<\/a>/);
  assert.match(en.html, /<h3>Components<\/h3>/);
  assert.match(en.html, /<h3>Utility Methods<\/h3>/);
  assert.match(en.html, /<h3>Contract<\/h3>/);
  assert.match(en.html, /<h3>Parameters, Events and Slots<\/h3>/);
  assert.match(en.html, /<th>Name<\/th><th>Type<\/th><th>Role<\/th><th>Default \/ Optional<\/th>/);
  assert.match(en.html, /<td>Parameter<\/td>/);
  assert.match(en.html, /<td>Event<\/td>/);
  assert.match(en.html, /<td>Slot<\/td>/);
  assert.match(en.html, /<td>Required<\/td>/);
  assert.match(en.html, /<p>Returns: ArkUI<\/p><h3>Usage Example<\/h3>/);
  assert.match(en.html, /Not yet compiled/);
  assert.match(en.html, /No safe usage example/);
  assert.match(en.html, /Back to overview/);
  assert.match(en.html, /<h2>Integrity<\/h2>/);
  assert.match(en.html, /中文组件用途：完成 \/ 参数 \/ 完整性/);
  assert.ok(en.markdown!.includes(en.symbols[0].signature));
  assert.ok(en.markdown!.includes(en.examples[0].text));
  assert.ok(en.markdown!.includes(en.examples[1].reason!));
  assert.match(en.markdown!, /^# Public Component and Utility Contracts/);
  assert.match(en.markdown!, /Status: Incomplete · API 20/);
  assert.match(en.markdown!, /Source: components\/Card.ets/);
  assert.match(en.markdown!, / · Event · /);
  assert.match(en.markdown!, / · Slot · Required/);
  assert.match(en.markdown!, /# Integrity/);
});

test('中英文空状态、未知 API 和源码回退提示各自本地化', async () => {
  for (const locale of ['zh-CN', 'en'] as const) {
    const english = locale === 'en';
    const empty = await docs({ projectRoot: process.cwd(), files: [], targetApi: null, locale });
    const data = empty.data as DocsData;
    assert.ok(data.html.includes(english ? 'No component docs yet' : '尚无组件文档'));
    assert.ok(data.markdown!.includes(english ? 'No component docs yet' : '尚无组件文档'));
    assert.ok(data.html.includes(english ? 'Generate Docs' : '生成文档'));
    assert.ok(data.markdown!.includes(english ? 'Generate Docs' : '生成文档'));
    assert.ok(data.html.includes(english ? 'API Unknown' : 'API 未确定'));
    assert.ok(data.markdown!.includes(english ? 'API Unknown' : 'API 未确定'));
    const run = await docs({ projectRoot: process.cwd(), locale, files: [
      snapshot('utils/optional.ts', 'export function optional(value?: string) { return value; }')
    ] });
    const populated = run.data as DocsData;
    assert.ok(populated.html.includes(english ? 'No description provided in source' : '源码未提供用途说明'));
    assert.ok(populated.markdown!.includes(english ? 'No description provided in source' : '源码未提供用途说明'));
    assert.ok(populated.html.includes(english ? 'No version requirements declared in source' : '源码未声明版本条件'));
    assert.ok(populated.html.includes(english ? 'Not explicitly declared' : '未显式声明'));
    assert.ok(populated.html.includes(english ? '<td>Optional</td>' : '<td>可选</td>'));
    assert.ok(populated.markdown!.includes(english ? ' · Optional' : ' · 可选'));
    assert.equal(populated.examples[0].status, 'unsupported');
    assert.match(populated.examples[0].reason!, /返回类型/);
    assert.ok(populated.html.includes(populated.examples[0].reason!));
    assert.ok(populated.markdown!.includes(populated.examples[0].reason!));
    populated.examples = [];
    assert.ok(renderDocsHtml(run).includes(english ? 'No compilable example generated' : '未生成可编译示例'));
    assert.ok(renderDocsMarkdown(run).includes(english ? 'No compilable example generated' : '未生成可编译示例'));
  }
});

test('任务与示例状态在两种文档格式中使用本地化 labels，不改变存储枚举', async () => {
  const run = await docs({ projectRoot: process.cwd(), locale: 'en', files: [
    snapshot('utils/echo.ts', 'export function echo(value: string): string { return value; }')
  ] });
  const data = run.data as DocsData;
  for (const [status, label] of [
    ['queued', 'Queued'], ['running', 'Running'], ['completed', 'Completed'],
    ['incomplete', 'Incomplete'], ['failed', 'Failed'], ['cancelled', 'Cancelled']
  ] as const) {
    run.status = status;
    assert.ok(renderDocsHtml(run).includes(`Extraction status ${label}`));
    assert.ok(renderDocsMarkdown(run).includes(`Status: ${label}`));
    assert.equal(run.status, status);
  }
  for (const [status, label] of [
    ['unverified', 'Not yet compiled'], ['passed', 'Compilation passed'],
    ['failed', 'Compilation failed'], ['unsupported', 'No safe usage example']
  ] as const) {
    data.examples[0].status = status;
    assert.ok(renderDocsHtml(run).includes(label));
    assert.ok(renderDocsMarkdown(run).includes(`Example: ${label}`));
    assert.equal(data.examples[0].status, status);
  }
});

test('两种语言都转义 HTML 动态文本并保留离线 CSP，渲染不改原文', async () => {
  const run = await docs({ projectRoot: process.cwd(), files: [
    snapshot('utils/echo.ts', 'export function echo(value: string): string { return value; }')
  ] });
  const data = run.data as DocsData, symbol = data.symbols[0], sample = data.examples[0];
  const unsafe = `中文 <img src="https://invalid.test/x" onerror='bad()'> & <script>bad</script>`;
  Object.assign(symbol, { id: unsafe, name: unsafe, file: unsafe, description: unsafe,
    signature: unsafe, version: unsafe, returnType: unsafe });
  Object.assign(symbol.parameters[0], { name: unsafe, type: unsafe, defaultValue: unsafe });
  Object.assign(sample, { symbolId: unsafe, text: unsafe, reason: unsafe });
  run.inputHash = unsafe;
  run.environment.targetApi = unsafe;
  run.missing = [unsafe];
  run.errors = [unsafe];
  const before = JSON.stringify({ symbol, sample });
  for (const locale of ['zh-CN', 'en'] as const) {
    data.locale = locale;
    const html = renderDocsHtml(run);
    assert.ok(html.includes('中文 &lt;img src=&quot;https://invalid.test/x&quot; onerror=&#39;bad()&#39;&gt; &amp; &lt;script&gt;bad&lt;/script&gt;'));
    assert.ok(!html.includes(unsafe));
    assert.ok(!/<script|<link|<img|<iframe|\son\w+\s*=['"]/i.test(html));
    assert.match(html, /content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'"/);
    const markdown = renderDocsMarkdown(run);
    assert.ok(markdown.includes(symbol.signature));
    assert.ok(markdown.includes(sample.text));
    assert.ok(markdown.includes(sample.reason!));
    assert.equal(JSON.stringify({ symbol, sample }), before);
  }
});

test('非法 locale 明确拒绝，不回退中文或注入 HTML 语言属性', async () => {
  const input = { projectRoot: process.cwd(), files: [] };
  const run = await docs(input);
  const data = run.data as DocsData;
  for (const locale of ['fr', '', 'en-US', 'EN', null, 1, 'en"><script>bad</script>']) {
    await assert.rejects(docs({ ...input, locale } as DocsInput), /locale/i);
    data.locale = locale as DocsData['locale'];
    assert.throws(() => renderDocsHtml(run), /locale/i);
    assert.throws(() => renderDocsMarkdown(run), /locale/i);
  }
});

test('正文独立组件与方法分区，源码高亮还原后逐字相同且无脚本', async () => {
  const run = await docs({ projectRoot: process.cwd(), files: [
    snapshot('utils/echo.ts', 'export function echo(value: string): string { return value; }'),
    snapshot('components/Badge.ets', '@ComponentV2\nexport struct Badge { build() { Text("badge") } }')
  ] });
  const data = run.data as DocsData;
  const main = data.html.slice(data.html.indexOf('<main'));
  const componentGroup = main.indexOf('id="components"');
  const utilityGroup = main.indexOf('id="utilities"');
  assert.ok(componentGroup >= 0 && utilityGroup > componentGroup);
  assert.ok(main.indexOf(`id="${data.symbols[1].id}"`) < utilityGroup);
  assert.ok(main.indexOf(`id="${data.symbols[0].id}"`) > utilityGroup);
  assert.match(main, /class="tok-keyword">export<\/span>/);
  assert.match(main, /class="tok-decorator">@ComponentV2<\/span>/);
  const decode = (html: string) => html.replace(/<[^>]*>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
  for (const item of [...data.symbols.map(s => s.signature), ...data.examples.map(e => e.text)])
    assert.ok([...main.matchAll(/<pre class="source"><code[^>]*>([\s\S]*?)<\/code><\/pre>/g)]
      .some(match => decode(match[1]) === item), 'Highlighter must preserve exact source text');
  assert.ok(!/<script|<iframe|<link/.test(data.html));
});
