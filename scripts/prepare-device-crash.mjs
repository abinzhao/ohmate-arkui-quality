import fs from 'node:fs/promises';
import path from 'node:path';
const root = path.resolve(import.meta.dirname, '..');
const parent = '/tmp/ohmate-host-validation';
const target = path.join(parent, 'project-device-crash');
if (!(await fs.stat(parent)).isDirectory()) throw Error('PARENT');
if (await fs.stat(target).then(() => true, () => false)) throw Error('TARGET_EXISTS');
await fs.cp(path.join(root, 'tests/fixtures/OHMateIdeFixture'), target, {
  recursive: true,
  filter: source => !path.relative(path.join(root, 'tests/fixtures/OHMateIdeFixture'), source).split(path.sep)
    .some(segment => ['build', '.hvigor', '.idea', 'oh_modules'].includes(segment))
});
const page = path.join(target, 'entry/src/main/ets/pages/Index.ets');
const original = await fs.readFile(page, 'utf8');
await fs.writeFile(page, original.replace(/@Entry[\s\S]*$/, `@Entry
@ComponentV2
struct Index {
  build() {
    Column() {
      Text('OHMate 受控系统日志验收')
      Button('触发受控 JSON 解析故障')
        .onClick(() => {
          // 仅临时验收副本故意解析非法输入，真实异常由系统faultlogger记录。
          JSON.parse('OHMate invalid JSON');
        })
    }
    .height('100%')
    .width('100%')
  }
}
`));
const app = path.join(target, 'AppScope/app.json5');
await fs.writeFile(app, (await fs.readFile(app, 'utf8')).replace('io.ohmate.ide.fixture', 'io.ohmate.ide.crash.verification'));
await fs.appendFile(path.join(target, 'AGENTS.md'), '\n## Controlled Faultlog Input\n\n临时副本bundle为io.ohmate.ide.crash.verification。按钮故意调用JSON.parse非法文本，仅验证系统faultlog导入；不是独立评测真值，不修改生产应用或既有用户工程。\n');
console.log(target);
