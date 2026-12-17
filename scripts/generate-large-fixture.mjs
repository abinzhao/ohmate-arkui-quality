import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const target = path.join(root, 'packages/QualLensDebugKit/largefixture/src/main/ets/generated');
const countArg = process.argv.indexOf('--count');
const count = countArg >= 0 ? Number(process.argv[countArg + 1]) : 1000;
const clean = process.argv.includes('--clean');

const header = `/* 自动生成的 QualLens 大型验证夹具；由 scripts/generate-large-fixture.mjs 生成，不要手工编辑。 */\n`;
const variants = [
  (id, n) => `@ComponentV2
struct LargeFixture${id} {
  @Local count: number = 0;
  @Local items: string[] = ['a', 'b', 'c'];

  aboutToAppear(): void {
    this.count = this.count;
    setInterval(() => { this.count = this.count + 1; }, 1000);
  }

  private mutate(): void {
    this.items = [...this.items];
  }

  build() {
    Column() {
      Column() {
        Column() {
          Column() {
            Column() {
              Column() {
                Text('deep')
              }
            }
          }
        }
      }
      Image($rawfile('quallens-runtime-marker.txt'))
      ForEach(this.items, (item: string) => {
        Text(item)
      })
      Text('animated').animation({ duration: 500 })
      Button('mutate').onClick(() => { this.mutate() })
      Text(String(this.count))
    }
  }
}
`,
  (id, n) => `@ComponentV2
struct LargeFixture${id} {
  @Local items: string[] = ['a', 'b', 'c'];

  build() {
    Column() {
      Text(String(JSON.parse('{"a":1}')))
      Text(JSON.stringify(this.items))
      ForEach(this.items, (item: string) => {
        Text(item)
      })
      Text('render-${n}')
    }
  }
}
`,
  (id, n) => `@ComponentV2
struct LargeFixture${id} {
  @Local items: string[] = [];

  aboutToAppear(): void {
    for (let i = 0; i < 100; i++) { this.items.push('item-' + i); }
  }

  build() {
    List() {
      ForEach(this.items, (item: string) => {
        ListItem() {
          Text(item)
        }
      })
    }
  }
}
`,
  (id, n) => `@ComponentV2
struct LargeFixture${id} {
  @Local total: number = 0;

  build() {
    Column() {
      Text(String(this.heavy(${n})))
    }
  }

  private heavy(seed: number): number {
    let total = seed;
    for (let i = 0; i < 10000; i++) { total += i; }
    return total;
  }
}
`,
  (id, n) => `@ComponentV2
struct LargeFixture${id} {
  @Local panelWidth: number = 100;

  build() {
    Column() {
      Tabs({ barPosition: BarPosition.Start }) {
        TabContent() { Text('a') }
        TabContent() { Text('b') }
      }.animationDuration(600)
      Button('animate').onClick(() => {
        animateTo({ duration: 100 }, () => { this.panelWidth = 200; })
      })
      Text('color').fontColor('#ffffff')
    }.width(this.panelWidth)
  }
}
`,
  (id, n) => `@ComponentV2
struct LargeFixture${id} {
  build() {
    Stack() {
      Column().width(10).height(10).backgroundColor(Color.Red)
      Column().width(10).height(10).backgroundColor(Color.Blue)
      Column() {
        Text('overlay-${n}')
      }
    }
  }
}
`,
  (id, n) => `@ComponentV2
struct LargeFixture${id} {
  @Local count: number = 0;

  aboutToAppear(): void {
    this.count = this.count;
  }

  build() {
    Column() {
      Column() {
        Column() {
          Text('depth-${n}')
        }
      }
      Button('+').onClick(() => { this.count = this.count + 1 })
      Text(String(this.count))
    }
  }
}
`,
  (id, n) => `@ComponentV2
struct LargeFixture${id} {
  @Local items: string[] = ['a', 'b', 'c'];

  build() {
    Column() {
      ForEach(this.items, (item: string) => {
        Text(item)
      })
      Image($rawfile('quallens-runtime-marker.txt'))
      Text('image-${n}')
    }
  }
}
`,
];

export function* largeFixtureSources(size) {
  if (!Number.isInteger(size) || size < 1 || size > 5000) throw Error('--count 必须是 1–5000 的整数');
  for (let i = 1; i <= size; i++) {
    const id = String(i).padStart(4, '0');
    yield { name: `LargeFixture${id}.ets`, text: header + variants[(i - 1) % variants.length](id, i) };
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  const sources = [...largeFixtureSources(count)];
  fs.mkdirSync(target, { recursive: true });
  if (clean) for (const entry of fs.readdirSync(target)) {
    if (entry.endsWith('.ets') || entry === 'README.md' || entry === 'index.json') {
      fs.rmSync(path.join(target, entry), { force: true });
    }
  }
  const manifest = sources.map(({ name, text }) => {
    fs.writeFileSync(path.join(target, name), text);
    return name;
  });
fs.writeFileSync(path.join(target, 'index.json'), JSON.stringify({
  schemaVersion: 'quallens.large-fixture/1',
  generatedAt: new Date().toISOString(),
  count,
  files: manifest,
}, null, 2) + '\n');
fs.writeFileSync(path.join(target, 'README.md'), `# 大型验证夹具

本目录由 \`pnpm large:generate\` 生成，用于 QualLens 大型工程扫描与稳定性验证。

- 默认 ${count} 个 ArkUI 组件文件。
- 覆盖嵌套、状态粒度、图片解码、ForEach、定时器、动画、渲染序列化、重计算等静态风险。
- 生成文件是验证数据，不是产品代码；不要手工编辑。
- 重新生成：\`pnpm large:generate --count ${count} --clean\`。
`);
console.log(`已生成 ${count} 个大型验证文件：${target}`);
}
