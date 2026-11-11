import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import JSON5 from 'json5';
import { CORE_VERSION, SCHEMA_VERSION, contentHash, stableHash,
  type Finding, type QualityRun, type TextSnapshot } from '@quallens/contracts';
import { projectContext } from '../context.js';
import { writeManagedArtifacts } from '../artifacts.js';
import { discoverParser, type ArkParser, type AstNode } from '../parser.js';
import { readQualityProject } from '../quality-project.js';
import { qualityLimits, checkCancelled } from '../quality-inputs.js';
import { resolveQualityScope } from '../module-scope.js';
import { escapeHtml } from '../reports.js';
import { DESIGN_RULES, DESIGN_RULE_VERSION, DESIGN_STYLE_BASELINE, designRule } from './design-rules.js';
import type { DesignAudit, DesignBrand, DesignColorToken, DesignContract, DesignData, DesignDevice,
  DesignFloatToken, DesignInput, DesignMode, DesignPage, DesignProfile, DesignTokenSet, DesignCodeFile,
  DesignHandoff } from './design-types.js';

const DEVICES: DesignDevice[] = ['phone', 'foldable', 'tablet', 'pc', 'wearable', 'tv'];
const DEFAULT_DEVICES: DesignDevice[] = ['phone', 'foldable', 'tablet', 'pc'];
const COMPONENT_NAMES = new Set(['Button', 'Text', 'Image', 'TextInput', 'TextArea', 'Search', 'Checkbox', 'Toggle',
  'Radio', 'Select', 'Slider', 'Progress', 'LoadingProgress', 'List', 'ListItem', 'Grid', 'GridItem', 'Scroll',
  'Swiper', 'Tabs', 'TabContent', 'Navigation', 'NavDestination', 'Row', 'Column', 'Stack', 'Flex', 'RelativeContainer',
  'Blank', 'Divider', 'SymbolGlyph', 'Web', 'Video', 'Refresh', 'WaterFlow', 'HdsNavigation', 'HdsNavDestination',
  'HdsTabs', 'HdsListItem', 'HdsListItemCard', 'HdsSideBar', 'HdsActionBar']);
const STATE_HINTS = /loading|empty|error|retry|failed|permission|denied|无数据|加载|空态|错误|重试|失败|权限|拒绝/i;
const HEX = /#[0-9a-fA-F]{3,8}\b/g;

interface ModuleConfig { module: string; deviceTypes: DesignDevice[]; pages: string[] }
interface PageCandidate { module: string; route: string; file: string; source: DesignPage['source'] }

function validMode(value: string | undefined): DesignMode {
  if (value === undefined) return 'audit';
  if (!['audit', 'brief', 'generate'].includes(value)) throw Error('DESIGN_MODE');
  return value as DesignMode;
}
function validDevices(value: DesignDevice[] | undefined): DesignDevice[] {
  if (value === undefined) return DEFAULT_DEVICES;
  if (!Array.isArray(value) || !value.length || value.length > DEVICES.length || new Set(value).size !== value.length ||
    value.some(device => !DEVICES.includes(device))) throw Error('DESIGN_DEVICES');
  return value.slice();
}
function validHex(value: string | undefined, fallback: string): string {
  if (value === undefined) return fallback;
  if (!/^#[0-9a-fA-F]{6}(?:[0-9a-fA-F]{2})?$/.test(value)) throw Error('DESIGN_COLOR');
  return value;
}
function text(value: unknown): string { return typeof value === 'string' ? value.trim() : ''; }
function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
}
function titleOfRoute(route: string): string {
  const tail = route.split('/').filter(Boolean).at(-1) ?? route;
  return tail.replace(/[-_]+/g, ' ').replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/\b\w/g, letter => letter.toUpperCase());
}
function normalizeFile(value: string): string { return value.replace(/\\/g, '/').replace(/^\.\//, ''); }
function pageFile(module: string, route: string): string { return `${module}/src/main/ets/${route.replace(/^\/+/, '')}.ets`; }
function sourceText(files: TextSnapshot[], file: string): string { return files.find(item => item.file === file)?.text ?? ''; }
function astText(node: AstNode | undefined, source: AstNode): string { return node?.getText(source) ?? ''; }
function decorators(parser: ArkParser, node: AstNode, source: AstNode): string[] {
  const k = parser.SyntaxKind;
  return [...(node.modifiers ?? []), ...(node.decorators ?? [])].filter(m => m.kind === k.Decorator)
    .map(m => astText(m.expression, source).split('(')[0]);
}
function walk(parser: ArkParser, node: AstNode, visitor: (node: AstNode) => void): void {
  const pending: AstNode[] = [node];
  let count = 0;
  while (pending.length) {
    if (++count > 200000) return;
    const current = pending.pop()!;
    visitor(current);
    parser.forEachChild(current, child => pending.push(child));
  }
}
function componentName(parser: ArkParser, node: AstNode, source: AstNode): string | undefined {
  const k = parser.SyntaxKind;
  if (node.kind === k.EtsComponentExpression && node.expression?.kind === k.Identifier) return astText(node.expression, source);
  if (node.kind === k.CallExpression && node.expression?.kind === k.Identifier) {
    const name = astText(node.expression, source);
    if (/^[A-Z]/.test(name)) return name;
  }
}
function attributeMap(parser: ArkParser, node: AstNode, source: AstNode): Map<string, AstNode> {
  const k = parser.SyntaxKind, result = new Map<string, AstNode>();
  let root = node;
  while (root.parent?.kind === k.PropertyAccessExpression && root.parent.expression === root &&
    root.parent.parent?.kind === k.CallExpression) {
    root = root.parent.parent;
    const name = astText(root.expression?.name, source);
    if (name) result.set(name, root);
  }
  return result;
}
function literalNumber(node: AstNode | undefined, parser: ArkParser, source: AstNode): number | undefined {
  if (!node) return undefined;
  const k = parser.SyntaxKind;
  if (node.kind === k.NumericLiteral) return Number(node.text);
  if (node.kind === k.StringLiteral) {
    const match = /^\s*(\d+(?:\.\d+)?)(?:vp|px)?\s*$/.exec(node.text);
    return match ? Number(match[1]) : undefined;
  }
  return undefined;
}
function addFinding(run: QualityRun, ruleId: string, snapshot: TextSnapshot, start: number, end: number,
  message: string, suggestion: string, confidence = 0.8): Finding | undefined {
  const rule = designRule(ruleId);
  const id = stableHash([ruleId, snapshot.file, start, end, message]).slice(0, 24);
  if (run.findings.some(item => item.id === id)) return;
  if (run.findings.length >= 2000) { run.missing.push('设计发现达到2000项上限'); run.status = 'incomplete'; return; }
  const category: Finding['category'] = rule.dimension === 'state' ? 'state' :
    rule.dimension === 'states' ? 'structure' : rule.dimension === 'globalization' ? 'compliance' : 'attribute';
  const finding: Finding = { id, ruleId, category, severity: rule.severity, confidence, file: snapshot.file,
    range: { start, end }, message, suggestion, applicableVersions: 'HarmonyOS 7 design baseline; current project evidence',
    evidence: [`source:${snapshot.file}:${snapshot.contentHash.slice(0, 12)}`], fixCapability: 'manual', status: 'open' };
  run.findings.push(finding);
  return finding;
}

async function readModules(root: string, files: TextSnapshot[], reader: { read(relative: string, required?: boolean): Promise<Buffer | undefined> }) {
  const modules: ModuleConfig[] = [];
  for (const snapshot of files.filter(file => /\/src\/main\/module\.json5$/.test(file.file))) {
    const value = record(JSON5.parse(snapshot.text));
    const module = record(value?.module);
    if (!module) continue;
    const modulePath = snapshot.file.slice(0, -'/src/main/module.json5'.length);
    const deviceTypes = Array.isArray(module.deviceTypes) ? module.deviceTypes.filter((item): item is DesignDevice =>
      typeof item === 'string' && DEVICES.includes(item as DesignDevice)) : [];
    const pages: string[] = [];
    const pagesRef = typeof module.pages === 'string' ? /^\$profile:([A-Za-z0-9_-]+)$/.exec(module.pages)?.[1] : undefined;
    if (pagesRef) {
      const profile = `${modulePath}/src/main/resources/base/profile/${pagesRef}.json`;
      await reader.read(profile);
      const profileText = sourceText(files, profile);
      if (profileText) try {
        const value = record(JSON.parse(profileText));
        if (Array.isArray(value?.src)) pages.push(...value.src.filter((item): item is string => typeof item === 'string'));
      } catch { /* The design audit reports unreadable route declarations through the missing list. */ }
    }
    modules.push({ module: modulePath, deviceTypes, pages });
  }
  return modules;
}

function collectPages(files: TextSnapshot[], modules: ModuleConfig[], selected: string[] | undefined, parser: ArkParser): DesignPage[] {
  const candidates: PageCandidate[] = [];
  for (const module of modules) for (const route of module.pages) candidates.push({ module: module.module, route,
    file: pageFile(module.module, route), source: 'route' });
  for (const snapshot of files.filter(file => file.file.endsWith('.ets') && /@Entry\b/.test(file.text))) {
    const parsed = parser.parse(snapshot.file, snapshot.text);
    let entryName = '';
    walk(parser, parsed, node => {
      if (!entryName && node.kind === parser.SyntaxKind.StructDeclaration && node.name &&
        decorators(parser, node, parsed).includes('Entry')) entryName = astText(node.name, parsed);
    });
    const module = modules.find(item => snapshot.file.startsWith(`${item.module}/`))?.module ?? snapshot.file.split('/src/')[0];
    const route = snapshot.file.replace(/^.*\/src\/main\/ets\//, '').replace(/\.ets$/, '');
    candidates.push({ module, route: entryName || route, file: snapshot.file, source: 'entry' });
  }
  const unique = new Map<string, PageCandidate>();
  for (const candidate of candidates) {
    const key = `${candidate.module}:${candidate.file}`;
    const previous = unique.get(key);
    if (previous?.source === 'route' && candidate.source === 'entry') continue;
    unique.set(key, candidate);
  }
  let values = [...unique.values()];
  if (selected?.length) values = values.filter(page => selected.some(selectedValue =>
    page.route === selectedValue || page.file === selectedValue || page.route.endsWith(selectedValue)));
  if (!values.length) values = candidates.slice(0, 8);
  const parsedCache = new Map<string, AstNode>();
  return values.slice(0, 64).map(candidate => {
    const snapshot = files.find(file => file.file === candidate.file);
    let ast = parsedCache.get(candidate.file);
    if (!ast && snapshot) { ast = parser.parse(snapshot.file, snapshot.text); parsedCache.set(candidate.file, ast); }
    const names = new Set<string>();
    if (ast && !ast.parseDiagnostics.length) walk(parser, ast, node => {
      const name = componentName(parser, node, ast!);
      if (name && COMPONENT_NAMES.has(name)) names.add(name);
    });
    const components = [...names].filter(name => !name.startsWith('Hds')).sort();
    const hdsComponents = [...names].filter(name => name.startsWith('Hds')).sort();
    const pageText = snapshot?.text ?? '';
    const states = STATE_HINTS.test(pageText) ? ['正常', '加载', '空态', '错误', '权限受限'] : ['正常', '待确认'];
    return { id: stableHash([candidate.module, candidate.route, candidate.file]).slice(0, 16),
      title: titleOfRoute(candidate.route), route: candidate.route, module: candidate.module, file: candidate.file,
      components, hdsComponents, states, source: candidate.source };
  });
}

function readTokens(files: TextSnapshot[], brand: DesignBrand | undefined, parser: ArkParser): DesignTokenSet {
  const colors = new Map<string, DesignColorToken>(), floats: DesignFloatToken[] = [];
  for (const snapshot of files.filter(file => /\/src\/main\/resources\/(?:base|dark)\/element\/[^/]+\.json$/.test(file.file))) {
    try {
      const value = record(JSON.parse(snapshot.text));
      if (Array.isArray(value?.color)) for (const raw of value.color) {
        const entry = record(raw), name = text(entry?.name), color = text(entry?.value);
        if (!name || !/^#[0-9a-fA-F]{3,8}$/.test(color)) continue;
        const existing = colors.get(name) ?? { name, value: color, file: snapshot.file };
        if (/\/dark\//.test(snapshot.file)) existing.dark = color; else { existing.value = color; existing.file = snapshot.file; }
        colors.set(name, existing);
      }
      if (Array.isArray(value?.float)) for (const raw of value.float) {
        const entry = record(raw), name = text(entry?.name), valueText = text(entry?.value);
        if (name && valueText) floats.push({ name, value: valueText, file: snapshot.file });
      }
    } catch { /* Invalid resources are reported by the project audit, not guessed here. */ }
  }
  const colorList = [...colors.values()].slice(0, 80);
  const preferred = (pattern: RegExp, fallback: string) => colorList.find(item => pattern.test(item.name))?.value ?? fallback;
  return { colors: colorList, floats: floats.slice(0, 80),
    accent: validHex(brand?.accent, preferred(/brand|accent|emphasize|primary/i, '#4F7CFF')),
    surface: validHex(brand?.surface, preferred(/surface|background|canvas/i, '#F6F7FB')),
    text: validHex(brand?.text, preferred(/font_primary|text_primary|ink/i, '#17171F')),
    fontFamily: brand?.fontFamily?.trim() || 'HarmonyOS Sans' };
}

function auditProject(run: QualityRun, files: TextSnapshot[], pages: DesignPage[], parser: ArkParser,
  devices: DesignDevice[]): DesignAudit {
  const dimensions = new Map<string, DesignAudit['dimensions'][number]>();
  const dimensionTitles: Record<string, string> = { tokens: '设计 Token', theme: '深浅色与主题', state: '状态管理',
    accessibility: '无障碍与可操作性', visual: '视觉语义', globalization: '全球化与 RTL', responsive: '响应式与多端',
    motion: '动效节奏', states: '页面状态覆盖' };
  const dim = (id: string, title: string) => {
    let value = dimensions.get(id);
    if (!value) { value = { id, title, status: 'missing', findingIds: [], missing: [] }; dimensions.set(id, value); }
    return value;
  };
  for (const rule of DESIGN_RULES) dim(rule.dimension, dimensionTitles[rule.dimension] ?? rule.dimension);
  const checked = new Set<string>();
  const add = (ruleId: string, snapshot: TextSnapshot, start: number, end: number, message: string,
    suggestion: string, confidence = 0.8) => {
    const finding = addFinding(run, ruleId, snapshot, start, end, message, suggestion, confidence);
    if (!finding) return;
    const dimension = dim(designRule(ruleId).dimension, dimensionTitles[designRule(ruleId).dimension] ?? designRule(ruleId).dimension);
    dimension.findingIds.push(finding.id); dimension.status = 'partial';
    checked.add(snapshot.file);
  };
  for (const snapshot of files.filter(file => /\.(ets|ts)$/.test(file.file) && !/\.d\.ts$/.test(file.file))) {
    checkCancelled();
    const source = snapshot.text;
    checked.add(snapshot.file);
    for (const match of source.matchAll(HEX)) {
      const before = source.slice(0, match.index).split('\n').at(-1) ?? '';
      if (/\$r\([^)]*$/.test(before)) continue;
      add('DESIGN-HARDCODED-COLOR', snapshot, match.index!, match.index! + match[0].length,
        `源码直接使用颜色 ${match[0]}，未通过语义颜色资源`, '改用 sys.color.* 或 app.color.*；品牌色集中定义并补深色值。', 0.85);
    }
    for (const match of source.matchAll(/@(State|Prop|Link|ObjectLink|Observed|Watch)\b/g))
      add('DESIGN-V1-STATE', snapshot, match.index!, match.index! + match[0].length,
        `使用 V1 状态装饰器 ${match[0]}`, '新增代码使用 @ComponentV2/@Local/@Param/@Event；迁移存量代码前先建立 V1/V2 边界。', 0.95);
    for (const match of source.matchAll(/\.fontSize\(\s*(['"]?)(\d+(?:\.\d+)?)(vp|px)?\1\s*\)/g))
      if (!/^\s*\$r\(/.test(source.slice(match.index!, match.index! + 40)))
        add('DESIGN-FONT-SCALE', snapshot, match.index!, match.index! + match[0].length,
          '字号使用固定数值，可能不跟随系统字体缩放', '优先使用系统排版资源或 fp，并用大字体验证换行、截断和操作可达性。', 0.75);
    for (const match of source.matchAll(/\.fontSize\(\s*(\d+(?:\.\d+)?)\s*\)/g)) {
      const size = Number(match[1]);
      if (!DESIGN_STYLE_BASELINE.typeScale.some(value => value === size))
        add('DESIGN-TYPE-SCALE', snapshot, match.index!, match.index! + match[0].length,
          `字号 ${size} 不在内置字阶中`, '使用内置字阶或系统排版资源；确需例外时记录设计理由并验证缩放。', 0.55);
    }
    for (const match of source.matchAll(/\.(padding|margin)\(\s*(\d+(?:\.\d+)?)(?:vp)?\s*\)/g)) {
      const value = Number(match[2]);
      if (value % 4 !== 0) add('DESIGN-SPACING-GRID', snapshot, match.index!, match.index! + match[0].length,
        `${match[1]} 使用 ${value}vp，偏离 4vp 网格`, '改用内置间距 Token，或记录视觉例外并验证密集布局。', 0.6);
    }
    for (const match of source.matchAll(/\.(padding|margin)\(\s*\{([^}]+)\}/g))
      for (const valueMatch of match[2].matchAll(/:\s*(\d+(?:\.\d+)?)/g)) {
        const value = Number(valueMatch[1]);
        if (value % 4 !== 0) add('DESIGN-SPACING-GRID', snapshot, match.index!, match.index! + match[0].length,
          `${match[1]} 使用 ${value}vp，偏离 4vp 网格`, '改用内置间距 Token，或记录视觉例外并验证密集布局。', 0.55);
      }
    for (const match of source.matchAll(/\.(width|height)\(\s*(\d+(?:\.\d+)?)(?:vp)?\s*\)/g)) {
      const value = Number(match[2]);
      if (match[1] === 'width' && value > 320 || match[1] === 'height' && value > 480)
        add('DESIGN-FIXED-DIMENSION', snapshot, match.index!, match.index! + match[0].length,
          `${match[1]} 使用固定 ${value}vp`, '改用百分比、栅格、constraintSize 或断点布局，并验证窄窗与分屏。', 0.6);
    }
    for (const match of source.matchAll(/[\u{1F300}-\u{1FAFF}]/gu))
      add('DESIGN-EMOJI-ICON', snapshot, match.index!, match.index! + match[0].length,
        '界面使用 Emoji 作为图标', '改用 HarmonyOS Symbol、HDS 图标或项目媒体资源，并提供无障碍名称。', 0.7);
    for (const match of source.matchAll(/\.(?:margin|padding|position|offset)\(\s*\{[^}]*\b(?:left|right)\s*:/g))
      add('DESIGN-RTL-DIRECTION', snapshot, match.index!, match.index! + match[0].length,
        '布局使用固定左右方向属性', '核对 RTL 阅读顺序；需要随语言翻转时使用 start/end 或本地化边距。', 0.55);
    for (const match of source.matchAll(/\b(?:width|height|windowWidth|windowHeight)\s*(?:<|<=|>|>=)\s*(600|840|1200|1600)\b/g))
      add('DESIGN-HARDCODED-BREAKPOINT', snapshot, match.index!, match.index! + match[0].length,
        `页面直接使用 ${match[1]} 断点数值`, '使用 WidthBreakpoint/HeightBreakpoint 或统一 BreakpointType，并覆盖目标窗口。', 0.55);
    for (const match of source.matchAll(/\.animationDuration\(\s*(\d+)\s*\)/g))
      if (Number(match[1]) > 500) add('DESIGN-LONG-MOTION', snapshot, match.index!, match.index! + match[0].length,
        `动画时长 ${match[1]}ms 超过内部审查阈值`, '结合任务目的、设备和减弱动效设置核对；500ms 不是平台硬限制。', 0.55);
    const ast = parser.parse(snapshot.file, source);
    if (!ast.parseDiagnostics.length) walk(parser, ast, node => {
      const name = componentName(parser, node, ast);
      if (!name || !['Button', 'Image', 'TextInput', 'Checkbox', 'Toggle', 'SymbolGlyph'].includes(name)) return;
      const attrs = attributeMap(parser, node, ast);
      const interactive = attrs.has('onClick') || name === 'Checkbox' || name === 'Toggle' || name === 'TextInput';
      if (!interactive) return;
      const arg = node.arguments?.[0];
      const hasName = attrs.has('accessibilityText') || name === 'TextInput' ||
        name === 'Button' && (arg?.kind === parser.SyntaxKind.StringLiteral && astText(arg, ast).trim() ||
          arg?.kind === parser.SyntaxKind.CallExpression && astText(arg.expression, ast) === '$r');
      if (!hasName) add('DESIGN-A11Y-NAME', snapshot, node.getStart(ast), node.getEnd(),
        `${name} 可交互节点未见明确无障碍名称`, '补充有业务意义的 accessibilityText，或核对父级组合语义与子文本。', 0.7);
      for (const key of ['width', 'height']) {
        const value = literalNumber(attrs.get(key)?.arguments?.[0], parser, ast);
        if (attrs.has('onClick') && value !== undefined && value < 40)
          add('DESIGN-TOUCH-TARGET', snapshot, attrs.get(key)!.getStart(ast), attrs.get(key)!.getEnd(),
            `${name} 的 ${key} 小于 40vp 内部审查阈值`, '核对实际热区、相邻控件和目标设备；必要时扩大可点击区域。', 0.65);
      }
    });
  }
  for (const page of pages) {
    const snapshot = files.find(file => file.file === page.file);
    if (snapshot && !STATE_HINTS.test(snapshot.text))
      add('DESIGN-STATE-COVERAGE', snapshot, 0, Math.min(snapshot.text.length, 1),
        `${page.title} 页面未出现加载、空态、错误或权限状态线索`, '按主任务核对正常、加载、空态、错误、取消、权限拒绝和能力不支持状态。', 0.45);
    if (snapshot && devices.some(device => ['tablet', 'pc', 'foldable'].includes(device)) &&
      page.components.some(name => ['Tabs', 'Navigation'].includes(name)) && page.hdsComponents.length === 0)
      add('DESIGN-HDS-ADAPTIVE', snapshot, 0, Math.min(snapshot.text.length, 1),
        `${page.title} 在多端目标下使用通用导航/页签且未发现 HDS 自适应组件`,
        '复核 HdsNavigation/HdsTabs/HdsSideBar 的适用性；该项只提示复核，不强制替换。', 0.4);
  }
  const colorFiles = files.filter(file => /\/src\/main\/resources\/base\/element\/color\.json$/.test(file.file));
  for (const snapshot of colorFiles) {
    const module = snapshot.file.replace('/src/main/resources/base/element/color.json', '');
    const darkFile = files.find(file => file.file === `${module}/src/main/resources/dark/element/color.json`);
    const darkNames = new Set<string>();
    if (darkFile) try {
      const value = record(JSON.parse(darkFile.text));
      if (Array.isArray(value?.color)) for (const raw of value.color) {
        const name = text(record(raw)?.name); if (name) darkNames.add(name);
      }
    } catch { /* Resource parse gaps are reported by the main quality scan. */ }
    try {
      const value = record(JSON.parse(snapshot.text));
      if (Array.isArray(value?.color)) for (const raw of value.color) {
        const entry = record(raw), name = text(entry?.name), color = text(entry?.value);
        if (name && /^#[0-9a-fA-F]{6,8}$/.test(color) && !darkNames.has(name))
          add('DESIGN-DARK-COLOR-MISSING', snapshot, 0, snapshot.text.length,
            `固定颜色 ${name} 没有同名 dark 覆盖`, '确认颜色是否应随主题变化；需要变化时补充 dark/element/color.json 并实测对比度。', 0.65);
      }
    } catch { /* ignored for the same reason as above. */ }
  }
  const baseStrings = files.filter(file => /\/src\/main\/resources\/base\/element\/string\.json$/.test(file.file));
  for (const snapshot of baseStrings) {
    const moduleRoot = snapshot.file.replace('/src/main/resources/base/element/string.json', '');
    const locales = new Set(files.flatMap(file => {
      const match = new RegExp(`^${moduleRoot.replace(/[.*+?^${}()|[\\]\\]/g, '\\$&')}\\/src\\/main\\/resources\\/([^/]+)\\/element\\/string\\.json$`).exec(file.file);
      return match && match[1] !== 'base' && match[1] !== 'dark' ? [match[1]] : [];
    }));
    for (const locale of locales) {
      const localized = files.find(file => file.file === `${moduleRoot}/src/main/resources/${locale}/element/string.json`);
      const names = new Set<string>();
      if (localized) try {
        const value = record(JSON.parse(localized.text));
        if (Array.isArray(value?.string)) for (const raw of value.string) { const name = text(record(raw)?.name); if (name) names.add(name); }
      } catch { /* ignored. */ }
      try {
        const value = record(JSON.parse(snapshot.text));
        if (Array.isArray(value?.string)) for (const raw of value.string) {
          const name = text(record(raw)?.name);
          if (name && !names.has(name)) add('DESIGN-MISSING-LOCALE', snapshot, 0, snapshot.text.length,
            `${locale} 缺少字符串 ${name}`, '补充目标语言资源并核对占位符类型、顺序和长文本布局。', 0.7);
        }
      } catch { /* ignored. */ }
    }
  }
  for (const value of dimensions.values()) {
    if (value.findingIds.length) value.status = value.missing.length ? 'partial' : 'checked';
    else if (checked.size) value.status = 'checked';
    else value.status = 'missing';
  }
  return { rules: DESIGN_RULES.map(rule => rule.id), checkedFiles: checked.size, findings: run.findings,
    missing: run.missing, dimensions: [...dimensions.values()] };
}

function buildContract(profile: DesignProfile, input: DesignInput, mode: DesignMode): DesignContract {
  const targetUsers = input.targetUsers?.trim() || 'HarmonyOS 应用用户';
  const brief = input.brief?.trim();
  const coreTasks = profile.pages.length ? profile.pages.map(page => page.title) :
    [brief ? brief.split(/\n|。|\./).find(Boolean)?.slice(0, 40) ?? '完成核心任务' : '完成核心任务'];
  const selectedRules = DESIGN_RULES.filter(rule => rule.dimension !== 'states' || profile.pages.length).map(rule => rule.id);
  return { schemaVersion: 'quallens.design-contract/1.0', product: profile.product, targetUsers,
    coreTasks: [...new Set(coreTasks)].slice(0, 32),
    principles: ['清晰的空间层级', '连续而可恢复的交互', '系统组件与 HDS 优先', '深浅色与大字体同步适配', '证据边界明确'],
    devices: profile.devices, pages: profile.pages,
    componentStrategy: ['系统专项组件/模板优先', '满足需求的 HDS 其次', '标准 ArkUI 或系统预置回退', '必要自定义并记录原因'],
    visualSystem: profile.visualSystem, styleBaseline: DESIGN_STYLE_BASELINE,
    states: ['默认', '加载', '空态', '错误', '取消/返回', '权限受限', '能力不支持'],
    rules: selectedRules,
    evidenceBoundary: '合同来自当前工程声明、源码和资源；设计稿预览是提案，不代表真机、读屏、对比度或 ATS 验收通过。' };
}

function renderMarkdown(profile: DesignProfile, contract: DesignContract, audit: DesignAudit, mode: DesignMode): string {
  const lines = [`# ${profile.product} 设计合同`, '', `模式：${mode}`, '', '## 设计目标', '',
    `- 目标用户：${contract.targetUsers}`, `- 核心任务：${contract.coreTasks.join('、')}`, `- 证据边界：${contract.evidenceBoundary}`, '',
    '## 页面', ''];
  for (const page of contract.pages) lines.push(`### ${page.title}`, `- 路由：\`${page.route}\``, `- 模块：\`${page.module}\``,
    `- 组件：${page.components.length ? page.components.join('、') : '待确认'}`, `- HDS：${page.hdsComponents.length ? page.hdsComponents.join('、') : '未识别'}`,
    `- 状态：${page.states.join('、')}`, '');
  lines.push('## 设计 Token', '', `- 强调色：${profile.visualSystem.accent}`, `- 表面色：${profile.visualSystem.surface}`,
    `- 主文字：${profile.visualSystem.text}`, `- 字体：${profile.visualSystem.fontFamily}`, '');
  if (profile.visualSystem.colors.length) lines.push('| 颜色 | 值 | 深色值 |', '| --- | --- | --- |',
    ...profile.visualSystem.colors.slice(0, 40).map(color => `| ${color.name} | ${color.value} | ${color.dark ?? '待确认'} |`), '');
  lines.push('## 审计发现', '');
  if (!audit.findings.length) lines.push('未发现当前规则集可确定的设计问题；这不代表真机体验已通过。');
  else for (const finding of audit.findings.slice(0, 100)) lines.push(`- **${finding.ruleId}** ${finding.message}（\`${finding.file}\`）`,
    `  - 建议：${finding.suggestion}`);
  if (audit.findings.length > 100) lines.push(`- … 其余 ${audit.findings.length - 100} 项见 JSON/IDE 结果`);
  return lines.join('\n') + '\n';
}

function renderBoard(profile: DesignProfile, contract: DesignContract, audit: DesignAudit, mode: DesignMode): string {
  const accent = profile.visualSystem.accent.replace('#', '');
  const red = Number.parseInt(accent.slice(0, 2), 16), green = Number.parseInt(accent.slice(2, 4), 16), blue = Number.parseInt(accent.slice(4, 6), 16);
  const soft = `rgba(${red},${green},${blue},.10)`;
  const colorCards = profile.visualSystem.colors.slice(0, 18).map(color => `<div class="swatch"><span style="background:${escapeHtml(color.value)}"></span><b>${escapeHtml(color.name)}</b><small>${escapeHtml(color.value)}</small></div>`).join('');
  const pages = contract.pages.map(page => `<article class="screen"><div class="screen-top"><span>${escapeHtml(page.module)}</span><span>${escapeHtml(page.route)}</span></div><div class="screen-body"><div class="screen-bar"></div><div class="screen-title">${escapeHtml(page.title)}</div><div class="screen-lines"><i></i><i></i><i></i></div><div class="screen-cards"><i></i><i></i></div></div><footer>${page.components.slice(0, 5).map(name => `<span>${escapeHtml(name)}</span>`).join('') || '<span>待确认组件</span>'}</footer></article>`).join('');
  const findings = audit.findings.slice(0, 30).map(finding => `<tr><td><code>${escapeHtml(finding.ruleId)}</code></td><td>${escapeHtml(finding.message)}</td><td>${escapeHtml(finding.file)}</td></tr>`).join('');
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(profile.product)} · QualLens Design Board</title><style>
  :root{--ink:${escapeHtml(profile.visualSystem.text)};--muted:#657085;--surface:${escapeHtml(profile.visualSystem.surface)};--card:#fff;--line:#dfe4ef;--accent:${escapeHtml(profile.visualSystem.accent)};--soft:${soft};--shadow:0 18px 50px rgba(31,48,91,.10)}
  *{box-sizing:border-box}body{margin:0;background:linear-gradient(135deg,#f7f9ff,#eef3ff 55%,#fbf8ff);color:var(--ink);font-family:${JSON.stringify(profile.visualSystem.fontFamily)},system-ui,sans-serif;line-height:1.5}main{max-width:1180px;margin:0 auto;padding:42px 28px 64px}.hero{display:flex;justify-content:space-between;gap:24px;align-items:end;padding:34px;border:1px solid rgba(255,255,255,.8);border-radius:24px;background:linear-gradient(135deg,rgba(255,255,255,.94),rgba(255,255,255,.65));box-shadow:var(--shadow)}.eyebrow{letter-spacing:.12em;text-transform:uppercase;font-size:11px;color:var(--accent);font-weight:700}.hero h1{font-size:34px;line-height:1.15;margin:8px 0}.hero p{max-width:620px;margin:0;color:var(--muted)}.pill{border:1px solid var(--line);border-radius:999px;padding:8px 12px;background:var(--card);font-size:12px;white-space:nowrap}.metrics{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin:18px 0 28px}.metric,.panel{background:rgba(255,255,255,.86);border:1px solid var(--line);border-radius:16px;box-shadow:0 8px 28px rgba(31,48,91,.05)}.metric{padding:16px}.metric b{display:block;font-size:24px}.metric span{font-size:12px;color:var(--muted)}.panel{padding:24px;margin-top:18px}.panel h2{font-size:17px;margin:0 0 14px}.swatches{display:grid;grid-template-columns:repeat(auto-fill,minmax(120px,1fr));gap:10px}.swatch{display:flex;flex-direction:column;gap:4px;padding:9px;border:1px solid var(--line);border-radius:12px;background:var(--card)}.swatch span{height:42px;border-radius:8px;border:1px solid rgba(0,0,0,.06)}.swatch b{font-size:11px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.swatch small{font-size:10px;color:var(--muted)}.screens{display:grid;grid-template-columns:repeat(auto-fill,minmax(190px,1fr));gap:16px}.screen{background:var(--card);border:1px solid var(--line);border-radius:18px;padding:12px;box-shadow:0 10px 24px rgba(31,48,91,.06)}.screen-top,.screen footer{display:flex;justify-content:space-between;gap:6px;font-size:10px;color:var(--muted)}.screen-body{margin:12px 0;padding:14px;border-radius:14px;background:linear-gradient(160deg,var(--soft),#fff);min-height:220px}.screen-bar{width:42%;height:8px;border-radius:8px;background:var(--accent);opacity:.75}.screen-title{font-size:18px;font-weight:700;margin:14px 0 16px}.screen-lines{display:flex;flex-direction:column;gap:7px}.screen-lines i{height:7px;border-radius:7px;background:#dfe7fb}.screen-lines i:nth-child(2){width:78%}.screen-lines i:nth-child(3){width:56%}.screen-cards{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:18px}.screen-cards i{height:54px;border-radius:10px;background:rgba(255,255,255,.85);border:1px solid #e4eafa}.screen footer{flex-wrap:wrap;justify-content:flex-start}.screen footer span{background:var(--soft);color:var(--accent);border-radius:999px;padding:3px 7px}table{width:100%;border-collapse:collapse;font-size:12px}td,th{padding:9px;border-bottom:1px solid var(--line);text-align:left;vertical-align:top}th{color:var(--muted);font-weight:600}code{font-family:ui-monospace,SFMono-Regular,monospace;color:var(--accent)}.boundary{margin-top:18px;padding:14px 16px;border-radius:12px;background:#fff8e8;border:1px solid #f0dfb7;color:#755c20;font-size:12px}@media(max-width:720px){main{padding:20px 14px 40px}.hero{display:block;padding:22px}.hero h1{font-size:27px}.metrics{grid-template-columns:repeat(2,1fr)}.panel{padding:18px}}
  </style></head><body><main><section class="hero"><div><div class="eyebrow">QualLens · HarmonyOS Design Board</div><h1>${escapeHtml(profile.product)}</h1><p>${escapeHtml(contract.targetUsers)} · ${escapeHtml(mode)} · ${escapeHtml(contract.coreTasks.join(' / '))}</p></div><div class="pill">${escapeHtml(profile.devices.join(' · '))}</div></section><section class="metrics"><div class="metric"><b>${contract.pages.length}</b><span>页面</span></div><div class="metric"><b>${profile.components.length}</b><span>组件</span></div><div class="metric"><b>${profile.visualSystem.colors.length}</b><span>颜色 Token</span></div><div class="metric"><b>${audit.findings.length}</b><span>设计发现</span></div></section><section class="panel"><h2>设计 Token</h2><div class="swatches">${colorCards || '<p>未读取到颜色资源；使用默认基线。</p>'}</div></section><section class="panel"><h2>页面蓝图</h2><div class="screens">${pages || '<p>未读取到页面路由。</p>'}</div></section><section class="panel"><h2>设计发现</h2>${findings ? `<table><thead><tr><th>规则</th><th>问题</th><th>位置</th></tr></thead><tbody>${findings}</tbody></table>` : '<p>当前规则集未发现可确定问题。</p>'}<div class="boundary">${escapeHtml(contract.evidenceBoundary)}</div></section></main></body></html>`;
}

function renderSvg(profile: DesignProfile, contract: DesignContract): string {
  const swatches = profile.visualSystem.colors.slice(0, 8).map((color, index) =>
    `<rect x="${64 + index * 118}" y="282" width="94" height="42" rx="12" fill="${escapeHtml(color.value)}"/>`).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="760" viewBox="0 0 1200 760"><defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#F7F9FF"/><stop offset="1" stop-color="#EEF3FF"/></linearGradient></defs><rect width="1200" height="760" fill="url(#bg)"/><rect x="44" y="44" width="1112" height="672" rx="32" fill="#FFFFFF" opacity=".86" stroke="#DFE4EF"/><text x="64" y="104" fill="${escapeHtml(profile.visualSystem.accent)}" font-family="system-ui,sans-serif" font-size="14" font-weight="700">QUALENS · HARMONYOS DESIGN BOARD</text><text x="64" y="164" fill="${escapeHtml(profile.visualSystem.text)}" font-family="system-ui,sans-serif" font-size="42" font-weight="700">${escapeHtml(profile.product)}</text><text x="64" y="204" fill="#657085" font-family="system-ui,sans-serif" font-size="17">${escapeHtml(contract.targetUsers)} · ${escapeHtml(profile.devices.join(' / '))}</text><text x="64" y="256" fill="#657085" font-family="system-ui,sans-serif" font-size="14">Design tokens</text>${swatches}<text x="64" y="390" fill="#657085" font-family="system-ui,sans-serif" font-size="14">Pages</text>${contract.pages.slice(0, 5).map((page, index) => `<g transform="translate(${64 + index * 214}, 420)"><rect width="188" height="220" rx="18" fill="#FFFFFF" stroke="#DFE4EF"/><rect x="14" y="14" width="160" height="80" rx="12" fill="${escapeHtml(profile.visualSystem.accent)}" opacity=".12"/><text x="14" y="126" fill="${escapeHtml(profile.visualSystem.text)}" font-family="system-ui,sans-serif" font-size="16" font-weight="700">${escapeHtml(page.title.slice(0, 12))}</text><text x="14" y="150" fill="#657085" font-family="system-ui,sans-serif" font-size="11">${escapeHtml(page.route.slice(0, 20))}</text><rect x="14" y="172" width="160" height="7" rx="4" fill="#DFE7FB"/><rect x="14" y="188" width="112" height="7" rx="4" fill="#DFE7FB"/></g>`).join('')}</svg>`;
}

function pageComponentName(page: DesignPage): string {
  const base = page.title.replace(/[^A-Za-z0-9]+/g, ' ').trim().split(/\s+/)
    .map(part => part ? part[0].toUpperCase() + part.slice(1) : '').join('') || 'Generated';
  const safe = /^[A-Za-z]/.test(base) ? base : `Page${base}`;
  return `${safe}DesignPage`;
}

function generatePageCode(page: DesignPage, contract: DesignContract, name = pageComponentName(page)): string {
  return `const ${name}_ACCENT: string = ${JSON.stringify(contract.visualSystem.accent)}\n` +
    `const ${name}_SURFACE: string = ${JSON.stringify(contract.visualSystem.surface)}\n` +
    `const ${name}_TEXT: string = ${JSON.stringify(contract.visualSystem.text)}\n` +
    `const ${name}_TEXT_SECONDARY: string = '#667085'\n\n` +
    `@Entry\n@ComponentV2\nstruct ${name} {\n  @Local state: string = 'default'\n\n  build() {\n` +
    `    Scroll() {\n      Column({ space: 16 }) {\n` +
    `        Text(${JSON.stringify(page.title)}).fontSize(24).fontWeight(FontWeight.Bold).fontColor(${name}_TEXT)\n` +
    `        Text(${JSON.stringify(page.route)}).fontSize(14).fontColor(${name}_TEXT_SECONDARY)\n` +
    `        ForEach(${JSON.stringify(page.components.slice(0, 6))}, (component: string) => {\n` +
    `          Row() {\n            Text(component).fontSize(16).fontColor(${name}_TEXT)\n            Blank()\n            Text(this.state === 'default' ? '待实现' : '已交互').fontSize(12).fontColor(${name}_TEXT_SECONDARY)\n` +
    `          }.width('100%').height(48).padding({ left: 16, right: 16 }).backgroundColor(${name}_SURFACE).borderRadius(12)\n` +
    `        }, (component: string) => component)\n` +
    `        Button('主要操作').width('100%').height(48).backgroundColor(${name}_ACCENT).fontColor(Color.White)\n` +
    `          .onClick(() => { this.state = 'next' })\n` +
    `      }.width('100%').padding(24)\n    }.width('100%').height('100%').backgroundColor(${name}_SURFACE)\n  }\n}\n`;
}

export async function design(input: DesignInput): Promise<QualityRun> {
  if (typeof input.projectRoot !== 'string' || !input.projectRoot.trim()) throw Error('INPUT: projectRoot');
  const mode = validMode(input.mode);
  const devices = validDevices(input.devices);
  if (input.brief !== undefined && (typeof input.brief !== 'string' || Buffer.byteLength(input.brief) > 16000)) throw Error('DESIGN_BRIEF');
  if (input.targetUsers !== undefined && (typeof input.targetUsers !== 'string' || Buffer.byteLength(input.targetUsers) > 2000)) throw Error('DESIGN_USERS');
  if (input.pages !== undefined && (!Array.isArray(input.pages) || input.pages.length > 64 || input.pages.some(page => typeof page !== 'string' || !page.trim()))) throw Error('DESIGN_PAGES');
  if (input.brand && typeof input.brand !== 'object') throw Error('DESIGN_BRAND');
  if (input.brand?.accent !== undefined) validHex(input.brand.accent, '#4F7CFF');
  if (input.brand?.surface !== undefined) validHex(input.brand.surface, '#F6F7FB');
  if (input.brand?.text !== undefined) validHex(input.brand.text, '#17171F');
  const root = await fs.realpath(input.projectRoot);
  const startedAt = new Date().toISOString();
  const limits = qualityLimits({ maxFiles: 5000, maxBytes: 32 * 1024 * 1024 });
  const context = await projectContext(root);
  const scope = await resolveQualityScope(root, { context, product: input.product, mode: 'product', signal: input.signal });
  const project = await readQualityProject(root, limits, [], input.signal, false, false,
    scope.selectedModules.map(module => module.path));
  for (const module of project.modules) {
    checkCancelled(input.signal);
    await project.reader.walk(`${module}/src`, 'sources');
    await project.reader.read(`${module}/Index.ets`);
  }
  const product = input.product ? context.products.find(item => item.name === input.product) :
    context.products.length === 1 ? context.products[0] : undefined;
  const parser = discoverParser();
  const modules = await readModules(root, project.reader.files, project.reader);
  const pages = collectPages(project.reader.files, modules, input.pages, parser);
  const components = [...new Set(project.reader.files.flatMap(snapshot => {
    if (!snapshot.file.endsWith('.ets')) return [];
    const ast = parser.parse(snapshot.file, snapshot.text);
    if (ast.parseDiagnostics.length) return [];
    const names: string[] = [];
    walk(parser, ast, node => { const name = componentName(parser, node, ast); if (name && COMPONENT_NAMES.has(name)) names.push(name); });
    return names;
  }))].sort();
  const hdsComponents = components.filter(name => name.startsWith('Hds'));
  const tokens = readTokens(project.reader.files, input.brand, parser);
  const deviceTypes = modules.flatMap(module => module.deviceTypes);
  const resolvedDevices = input.devices?.length ? devices : deviceTypes.length ? [...new Set(deviceTypes)] : devices;
  const locales = [...new Set(project.reader.files.flatMap(file => {
    const match = /\/src\/main\/resources\/([^/]+)\/element\/[^/]+\.json$/.exec(file.file);
    return match && match[1] !== 'base' && match[1] !== 'dark' ? [match[1]] : [];
  }))].sort();
  const appSnapshot = project.reader.files.find(file => file.file === 'AppScope/app.json5');
  let bundleName = context.bundleType;
  if (appSnapshot) try {
    const app = record(record(JSON5.parse(appSnapshot.text))?.app);
    bundleName = text(app?.bundleName) || bundleName;
  } catch { /* app.json5 errors are already reported by projectContext. */ }
  const profile: DesignProfile = { product: product?.name ?? path.basename(root), bundleName,
    targetApi: product?.targetApi, compatibleApi: product?.compatibleApi, modules: project.modules, devices: resolvedDevices,
    locales, pages, components, hdsComponents, visualSystem: tokens, sourceFiles: project.reader.identities.length };
  const run: QualityRun = { schemaVersion: SCHEMA_VERSION, runId: randomUUID(), taskType: 'design', producer: `core@${CORE_VERSION}`,
    projectId: contentHash(root), scope: project.reader.identities.map(file => file.file), inputHash: '',
    environment: { coreVersion: CORE_VERSION, rulesVersion: DESIGN_RULE_VERSION, product: product?.name ?? null,
      targetApi: product?.targetApi ?? null, compatibleApi: product?.compatibleApi ?? null, parserVersion: parser.sdkVersion,
      devices: resolvedDevices }, status: 'completed', startedAt, finishedAt: '', findings: [], evidence: [],
    missing: [...project.reader.missing, ...context.missing, ...context.errors], errors: [] };
  const audit = auditProject(run, project.reader.files, pages, parser, resolvedDevices);
  const contract = buildContract(profile, input, mode);
  const html = renderBoard(profile, contract, audit, mode);
  const markdown = renderMarkdown(profile, contract, audit, mode);
  const svg = renderSvg(profile, contract);
  const usedNames = new Set<string>();
  const codeSources = pages.map(page => {
    const base = pageComponentName(page);
    let name = base, suffix = 2;
    while (usedNames.has(name)) name = `${base}${suffix++}`;
    usedNames.add(name);
    return { page, fileName: `${name}.design.ets`, code: generatePageCode(page, contract, name) };
  });
  const codeFiles: DesignCodeFile[] = codeSources.map(source => ({ pageId: source.page.id, fileName: source.fileName,
    parseStatus: parser.parse(source.fileName, source.code).parseDiagnostics.length ? 'failed' : 'passed' }));
  const codeStatus = !codeFiles.length ? 'unsupported' : codeFiles.every(file => file.parseStatus === 'passed') ? 'parse-passed' : 'parse-failed';
  const handoff: DesignHandoff = { schemaVersion: 'quallens.design-handoff/1.0',
    pages: pages.map(page => ({ id: page.id, title: page.title, route: page.route, components: page.components,
      states: contract.states, tokenMap: { accent: contract.visualSystem.accent, surface: contract.visualSystem.surface,
        text: contract.visualSystem.text, text_secondary: '#667085', spacing: '4/8/12/16/24/32', type_scale: '12/14/16/20/24/32' } })),
    states: contract.states, tokens: { accent: contract.visualSystem.accent, surface: contract.visualSystem.surface,
      text: contract.visualSystem.text, radius: '12', minimum_touch_target: '44' }, codeFiles };
  const json = JSON.stringify({ schema: 'quallens.design/1.0', generatedAt: startedAt, mode, profile, contract, audit,
    codeFiles, codeStatus, handoff }, null, 2);
  const summary = `设计${mode === 'audit' ? '审阅' : mode === 'brief' ? '简报' : '生成'} · ${pages.length} 个页面 · ${run.findings.length} 项发现`;
  const inputHash = stableHash({ mode, profile, contract, audit: audit.rules, files: project.reader.identities,
    brief: input.brief ?? '', brand: input.brand ?? null, rules: DESIGN_RULE_VERSION });
  run.inputHash = inputHash;
  run.environment.configurationHash = context.inputHash;
  run.environment.moduleScopeHash = stableHash(project.modules);
  run.evidence = project.reader.identities.slice(0, 500).map((file, index) => ({ id: `design-source-${index}`,
    source: file.file, sourceVersion: file.revision, contentHash: file.contentHash, inputHash, createdAt: startedAt,
    environment: { origin: file.origin, kind: file.kind }, result: 'read', missing: [] }));
  run.missing = [...new Set(run.missing)];
  if (run.missing.length) run.status = 'incomplete';
  const written = await writeManagedArtifacts(root, 'design', run.runId, [
    { name: 'design-board.html', role: 'html', contentType: 'text/html', content: html },
    { name: 'design-contract.md', role: 'markdown', contentType: 'text/markdown', content: markdown },
    { name: 'design-spec.json', role: 'json', contentType: 'application/json', content: json },
    { name: 'design-handoff.json', role: 'json', contentType: 'application/json', content: JSON.stringify(handoff, null, 2) },
    { name: 'design-cover.svg', role: 'svg', contentType: 'image/svg+xml', content: svg },
    ...codeSources.map(source => ({ name: source.fileName, role: 'code' as const, contentType: 'text/plain',
      content: source.code }))
  ], input.signal);
  for (const file of codeFiles) file.artifactId = written.artifacts.find(artifact =>
    artifact.name === file.fileName && artifact.role === 'code')?.id;
  run.finishedAt = new Date().toISOString();
  const data: DesignData = { schemaVersion: 'quallens.design/1.0', mode, summary, profile, contract, audit,
    artifactsRoot: written.root, artifacts: written.artifacts, codeFiles, codeStatus, handoff, html, markdown, json, svg };
  run.data = data;
  return run;
}

export { DESIGN_RULES, DESIGN_RULE_VERSION, DESIGN_STYLE_BASELINE };
