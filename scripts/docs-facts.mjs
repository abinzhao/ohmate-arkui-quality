import fs from 'node:fs/promises';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const checkOnly = process.argv.includes('--check');

async function read(relative) {
  return fs.readFile(path.join(root, relative), 'utf8');
}

function block(source, marker) {
  const start = source.indexOf(marker);
  if (start < 0) throw Error(`未找到标记：${marker}`);
  const end = source.indexOf('\n];', start);
  if (end < 0) throw Error(`未找到块结束：${marker}`);
  return source.slice(start, end);
}

function countRows(text, pattern) {
  return [...text.matchAll(pattern)].length;
}

const metadata = JSON.parse(await read('package.json'));
const qualityAnalysis = await read('packages/core/src/quality-analysis.ts');
const faultStatic = await read('packages/core/src/fault-static-rules.ts');
const faultRules = await read('packages/core/src/fault-rules.ts');
const argumentsSource = await read('packages/cli/src/arguments.ts');
const appgalleryRules = await read('packages/core/src/appgallery/appgallery-rules.ts');
const knowledge = JSON.parse(await read('packages/core/resources/knowledge/manifest.json'));
const skillCatalog = JSON.parse(await read('packages/core/resources/skills/catalog.json'));

const dimensions = countRows(block(qualityAnalysis, 'const titles'), /\['[a-z][a-z0-9-]+',\s*'[^']+',\s*'[^']+'\]/g);
const staticRules = countRows(block(faultStatic, 'const rows'), /^\s*\['[A-Z][A-Z0-9-]+',/gm);
const governCommands = countRows(argumentsSource, /^\s*'govern [a-z-]+':/gm);
const appgalleryItems = countRows(block(appgalleryRules, 'const groups'), /^\s*\['AG-[A-Z0-9-]+',/gm);
const faultVersion = /FAULT_RULE_VERSION = '([^']+)'/.exec(faultRules)?.[1];
const appgalleryVersion = /APPGALLERY_RULE_VERSION = '([^']+)'/.exec(appgalleryRules)?.[1];
if (!faultVersion || !appgalleryVersion) throw Error('规则版本标记缺失');
if (!dimensions || !staticRules || !governCommands || !appgalleryItems) throw Error('统计结果为零，请检查解析标记');

const facts = {
  version: metadata.version,
  qualityDimensions: dimensions,
  staticRules,
  faultRuleVersion: faultVersion,
  governanceCommands: governCommands,
  appgalleryItems,
  appgalleryVersion,
  knowledge: {
    documents: knowledge.documents,
    sources: knowledge.sources,
    skills: knowledge.skills,
    textBytes: knowledge.textBytes
  }
};

const rows = [
  ['产品版本', facts.version, 'package.json'],
  ['静态检查维度', String(facts.qualityDimensions), 'packages/core/src/quality-analysis.ts'],
  ['静态规则', String(facts.staticRules), 'packages/core/src/fault-static-rules.ts'],
  ['故障规则库版本', facts.faultRuleVersion, 'packages/core/src/fault-rules.ts'],
  ['质量治理命令', String(facts.governanceCommands), 'packages/cli/src/arguments.ts'],
  ['AppGallery 规则条目', String(facts.appgalleryItems), 'packages/core/src/appgallery/appgallery-rules.ts'],
  ['AppGallery 规则版本', facts.appgalleryVersion, 'packages/core/src/appgallery/appgallery-rules.ts'],
  ['离线知识文档', String(facts.knowledge.documents), 'packages/core/resources/knowledge/manifest.json'],
  ['离线知识来源', String(facts.knowledge.sources), 'packages/core/resources/knowledge/manifest.json'],
  ['离线知识技能包', String(facts.knowledge.skills), 'packages/core/resources/knowledge/manifest.json'],
  ['运行时技能', String(skillCatalog.skills.length), 'packages/core/resources/skills/catalog.json']
];

const markdown = [
  '<!-- 由 scripts/docs-facts.mjs 生成，请勿手工编辑；更新：pnpm docs:facts -->',
  '',
  '# 事实快照',
  '',
  'README、用户文档与发行说明中的可量化描述以本表为准，不再各自手写。',
  '故障规则库的运行时条目总数由 `quallens rules catalog` 输出，随规则增删变化，不在文档中固定。',
  '',
  '| 事实 | 值 | 来源 |',
  '|---|---|---|',
  ...rows.map(([name, value, source]) => `| ${name} | ${value} | \`${source}\` |`),
  ''
].join('\n');

const target = path.join(root, 'docs/_generated/facts.md');
const previous = await fs.readFile(target, 'utf8').catch(() => undefined);
if (checkOnly) {
  if (previous !== markdown) {
    console.error('事实快照已过期，请运行 pnpm docs:facts 后提交 docs/_generated/facts.md');
    process.exitCode = 1;
  } else {
    console.log('事实快照一致：docs/_generated/facts.md');
  }
} else {
  await fs.mkdir(path.dirname(target), { recursive: true });
  await fs.writeFile(target, markdown);
  console.log(`事实快照已写入 docs/_generated/facts.md（${rows.length} 项）`);
}

// 结论性声明与证据同步：能力矩阵已验证的证据，不能在手写文档里继续写成“未完成”。
// 只检查用户可见文档，历史验收记录保留原样。
const capabilities = JSON.parse(await read('docs/acceptance/capabilities.json'));
const evidenceStatus = new Map((capabilities.evidence ?? []).map(item => [item.id, item.status]));
const optional = async relative => fs.readFile(path.join(root, relative), 'utf8').catch(() => '');
const p5 = await optional('docs/acceptance/P5.md');
const claims = [
  { when: evidenceStatus.get('p3-device-api20') === 'verified', files: ['README.md', 'docs/faq.md', 'docs/roadmap.md'],
    pattern: /API ?20[^\n]{0,40}(未完成|仍缺|未验证|尚未)/,
    hint: 'p3-device-api20 已验证 API20 运行，请同步文档结论' },
  { when: evidenceStatus.get('p3-device-api20') === 'verified', files: ['docs/legal/RELEASE-NOTES.md'],
    section: ['## 0.2.3', '## 0.2.2', '## 0.2.0'],
    pattern: /API ?20[^\n]{0,40}(未完成|仍缺|未验证|尚未)/,
    hint: '当前发行说明的 API20 结论已过期' },
  { when: evidenceStatus.get('p1-host') === 'verified', files: ['docs/performance.md'],
    pattern: /仍无 2 小时|soak test 未执行/,
    hint: 'p1-host 已包含 7,200,270 毫秒长时负载，请同步性能文档' },
  { when: /P1-1 通过当前验收门禁/.test(p5), files: ['README.md'],
    pattern: /独立人工评测尚未完成/,
    hint: 'P5 准确率门禁已通过，请改为“非实现者盲标与外部签署待补”' }
];
const stale = [];
for (const claim of claims) {
  if (!claim.when) continue;
  for (const relative of claim.files) {
    const source = await optional(relative);
    if (!source) continue;
    let scoped = source;
    if (claim.section) {
      const start = source.indexOf(claim.section[0]), end = source.indexOf(claim.section[1]);
      scoped = start < 0 ? '' : source.slice(start, end < 0 ? undefined : end);
    }
    if (claim.pattern.test(scoped)) stale.push(`${relative}：${claim.hint}`);
  }
}
if (stale.length) {
  console.error(['文档结论与验收证据不一致：', ...stale].join('\n'));
  process.exitCode = 1;
} else console.log('文档结论与能力矩阵一致');
