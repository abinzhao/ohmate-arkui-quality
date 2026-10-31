import fs from 'node:fs/promises';
import path from 'node:path';
import { PATTERNS } from '../packages/core/src/crash-patterns.js';
import { stableHash } from '../packages/contracts/src/index.js';

const destination = path.resolve(process.argv[2] ?? '../OHMate-故障模式知识库-20261031.md');
await fs.access(path.dirname(destination));
const mechanisms = PATTERNS.filter(p => p.classification === 'mechanism');
const body = '# OHMate 故障模式知识库\n\n' +
  `根因机制 ${mechanisms.length} 条：JS ${mechanisms.filter(p => p.family === 'js').length}、Native ${mechanisms.filter(p => p.family === 'native').length}。另有28条信号分类，不计入机制数。知识身份：\`${stableHash(PATTERNS)}\`。\n\n` +
  '面向 HarmonyOS 开发者。每条描述日志可支持的失败机制；原始业务责任仍需源码、版本匹配符号与调用链。离线解析面向HarmonyOS 6.0.0及以上的匹配日志；日志消息可能随运行时变化，未知消息保留不支持。发行HAR当前最低API26，不能安装到较早API设备。\n\n' +
  mechanisms.map((p, i) => `## ${i + 1}. ${p.name}\n\n` +
    `标识：\`${p.id}\`。适用：${p.version}。\n\n` +
    `触发证据：\`${JSON.stringify(p.trigger)}\`。必需字段：${p.required.join('、')}。\n\n` +
    `排除条件：${p.exclusions.join('；')}。\n\n机制：${p.cause}。修复：${p.fix}。\n\n验证：${p.verify}。\n\n` +
    `来源：${p.source.name} / ${p.source.section}，版本 ${p.source.version}，SHA-256 \`${p.source.contentHash}\`。\n`).join('\n') +
  '\n## 版本与能力边界\n\n' +
  '| 能力 | 6.0.0+ 离线输入 | 运行前提 |\n| --- | --- | --- |\n' +
  '| JS异常机制 | 支持匹配的异常类型、消息和帧 | SourceMap未自动反解；混淆责任需额外符号 |\n' +
  '| Native机制 | 支持GWP-ASan和两类精确fatal | BuildId、访问/申请/释放栈需人工或专项工具复核 |\n' +
  '| 冻屏、堆增长、布局卡顿 | 接收相关日志与知识检索，证据不足返回missing | 不以候选检索宣称唯一根因 |\n' +
  '| ArkUI静态扫描 | 使用当前SDK/parser检查提供源码 | target API明确，构建/设备性能单独验证 |\n' +
  '| Debug Kit HAR | 当前不支持早于API26运行 | 字节码HAR最低版本按metadata核对 |\n\n' +
  '来源及正反例验证命令：`pnpm verify:knowledge`。开发验证不属于独立评测或专家签署。\n';
await fs.writeFile(destination, body);
console.log(destination);
