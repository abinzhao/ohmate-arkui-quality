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
import type { DesignAudit, DesignColorToken, DesignDevice, DesignFloatToken, DesignPage, DesignProfile, DesignReviewData,
  DesignReviewInput, DesignThemeAnalysis, DesignThemeRole, DesignTokenSet } from './design-types.js';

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

function validDevices(value: DesignDevice[] | undefined): DesignDevice[] {
  if (value === undefined) return DEFAULT_DEVICES;
  if (!Array.isArray(value) || !value.length || value.length > DEVICES.length || new Set(value).size !== value.length ||
    value.some(device => !DEVICES.includes(device))) throw Error('DESIGN_DEVICES');
  return value.slice();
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
      } catch { /* The design review reports unreadable route declarations through the missing list. */ }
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

function readTokens(files: TextSnapshot[]): DesignTokenSet {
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
    accent: preferred(/brand|accent|emphasize|primary/i, '#4F7CFF'),
    surface: preferred(/surface|background|canvas/i, '#F6F7FB'),
    text: preferred(/font_primary|text_primary|ink/i, '#17171F'),
    fontFamily: 'HarmonyOS Sans' };
}

function analyzeTheme(files: TextSnapshot[], profile: DesignProfile, audit: DesignAudit): DesignThemeAnalysis {
  const colorFiles = files.filter(file => /\/src\/main\/resources\/(?:base|dark|2in1-dark)\/element\/[^/]+\.json$/.test(file.file))
    .map(file => file.file).slice(0, 80);
  const colors = profile.visualSystem.colors;
  const missingDark = colors.filter(color => !color.dark).map(color => color.name).slice(0, 80);
  const roles: DesignThemeRole[] = DESIGN_STYLE_BASELINE.semanticColorRoles.map(role => {
    const token = colors.find(color => new RegExp(role.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i').test(color.name));
    return { role, ...(token ? { token: token.name, value: token.value, ...(token.dark ? { dark: token.dark } : {}) } : {}),
      status: token ? token.dark ? 'checked' : 'partial' : 'missing' };
  });
  return { baseColors: colors.length, darkColors: colors.filter(color => !!color.dark).length, missingDark,
    semanticRoles: roles, hardcodedColorCount: audit.findings.filter(finding => finding.ruleId === 'DESIGN-HARDCODED-COLOR').length,
    colorFiles };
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

function renderReviewMarkdown(profile: DesignProfile, audit: DesignAudit, theme: DesignThemeAnalysis): string {
  const lines = [`# ${profile.product} 设计审阅报告`, '',
    `- 产品：${profile.product}`,
    `- 模块：${profile.modules.join('、') || '未识别'}`,
    `- 目标设备：${profile.devices.join('、')}`,
    `- 页面：${profile.pages.length} 个`,
    `- 颜色 Token：${theme.baseColors} 个，其中深色覆盖 ${theme.darkColors} 个`,
    `- 设计发现：${audit.findings.length} 项`, '',
    '## 配色与主题', ''];
  if (profile.visualSystem.colors.length) lines.push('| 颜色 | 浅色值 | 深色值 |', '| --- | --- | --- |',
    ...profile.visualSystem.colors.slice(0, 80).map(color => `| ${color.name} | ${color.value} | ${color.dark ?? '待确认'} |`), '');
  else lines.push('未读取到颜色资源。');
  lines.push('', '### 语义角色覆盖', '');
  for (const role of theme.semanticRoles) lines.push(`- ${role.role}：${role.token ? `\`${role.token}\` ${role.value ?? ''}${role.dark ? ` / dark ${role.dark}` : ' / 深色待确认'}` : '未找到对应 Token'}`);
  lines.push('', '## 页面与组件', '');
  for (const page of profile.pages) lines.push(`### ${page.title}`, `- 路由：\`${page.route}\``, `- 模块：\`${page.module}\``,
    `- 组件：${page.components.length ? page.components.join('、') : '待确认'}`, `- HDS：${page.hdsComponents.length ? page.hdsComponents.join('、') : '未识别'}`,
    `- 状态线索：${page.states.join('、')}`, '');
  lines.push('## 设计发现', '');
  if (!audit.findings.length) lines.push('当前规则集未发现可确定的设计问题；这不代表真机、读屏、对比度或 ATS 验收通过。');
  else for (const finding of audit.findings.slice(0, 200)) lines.push(`- **${finding.severity.toUpperCase()} · ${finding.ruleId}** ${finding.message}`,
    `  - 位置：\`${finding.file}\``, `  - 建议：${finding.suggestion}`, `  - 置信度：${finding.confidence}`);
  if (audit.findings.length > 200) lines.push(`- … 其余 ${audit.findings.length - 200} 项见 JSON/HTML 报告`);
  lines.push('', '## 证据边界', '',
    '本报告只描述当前工程源码、资源与声明中可复核的事实和启发式候选；不替代真机、读屏、焦点、对比度、字体缩放、RTL 或 ATS 验收。');
  return lines.join('\n') + '\n';
}

function renderReviewHtml(profile: DesignProfile, audit: DesignAudit, theme: DesignThemeAnalysis): string {
  const accent = profile.visualSystem.accent;
  const swatches = profile.visualSystem.colors.slice(0, 80).map(color => `<div class="swatch"><span style="background:${escapeHtml(color.value)}"></span><div><b>${escapeHtml(color.name)}</b><small>${escapeHtml(color.value)}${color.dark ? ` · dark ${escapeHtml(color.dark)}` : ' · 深色待确认'}</small></div></div>`).join('');
  const roles = theme.semanticRoles.map(role => `<div class="role ${role.status}"><b>${escapeHtml(role.role)}</b><span>${escapeHtml(role.token ?? '未找到')}</span><small>${role.status === 'checked' ? '已覆盖深浅色' : role.status === 'partial' ? '深色待确认' : '未找到语义 Token'}</small></div>`).join('');
  const pages = profile.pages.map(page => `<article class="page"><div class="page-head"><h3>${escapeHtml(page.title)}</h3><span>${escapeHtml(page.route)}</span></div><p>${escapeHtml(page.module)}</p><div class="chips">${page.components.slice(0, 8).map(name => `<i>${escapeHtml(name)}</i>`).join('')}${page.hdsComponents.slice(0, 4).map(name => `<i class="hds">${escapeHtml(name)}</i>`).join('')}</div><small>${escapeHtml(page.states.join(' · '))}</small></article>`).join('');
  const findings = audit.findings.slice(0, 200).map(finding => `<tr><td><span class="severity ${finding.severity}">${finding.severity}</span></td><td><code>${escapeHtml(finding.ruleId)}</code><br>${escapeHtml(finding.message)}</td><td>${escapeHtml(finding.file)}</td><td>${escapeHtml(finding.suggestion)}</td></tr>`).join('');
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(profile.product)} · 设计审阅报告</title><style>
  :root{--accent:${escapeHtml(accent)};--text:#172033;--muted:#667085;--line:#e2e7ef;--surface:#fff;--bg:#f4f6fa;--danger:#b42318;--warning:#9a5b00;--success:#26734d}*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font-family:"HarmonyOS Sans","HarmonyOS Sans SC",system-ui,sans-serif;line-height:1.55}main{max-width:1120px;margin:0 auto;padding:40px 24px 70px}.hero{padding:32px;background:var(--surface);border:1px solid var(--line);border-radius:16px;box-shadow:0 16px 40px rgba(25,40,70,.08)}.eyebrow{font-size:11px;letter-spacing:.12em;color:var(--accent);font-weight:750;text-transform:uppercase}.hero h1{font-size:32px;line-height:1.15;margin:8px 0}.hero p{color:var(--muted);margin:0}.metrics{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin:18px 0}.metric,.panel{background:var(--surface);border:1px solid var(--line);border-radius:14px}.metric{padding:16px}.metric b{font-size:24px;display:block}.metric span{font-size:11px;color:var(--muted)}.panel{padding:22px;margin-top:18px}.panel h2{font-size:17px;margin:0 0 14px}.swatches{display:grid;grid-template-columns:repeat(auto-fill,minmax(180px,1fr));gap:9px}.swatch{display:flex;gap:9px;align-items:center;padding:8px;border:1px solid var(--line);border-radius:10px}.swatch>span{width:38px;height:38px;border-radius:9px;flex:none;border:1px solid rgba(0,0,0,.08)}.swatch b{display:block;font-size:11px}.swatch small{display:block;font-size:10px;color:var(--muted)}.roles{display:grid;grid-template-columns:repeat(auto-fill,minmax(160px,1fr));gap:8px;margin-top:16px}.role{padding:11px;border:1px solid var(--line);border-radius:10px}.role b,.role span,.role small{display:block}.role b{font-size:11px}.role span{font-size:11px;color:var(--accent);overflow:hidden;text-overflow:ellipsis}.role small{font-size:10px;color:var(--muted)}.role.missing{border-color:#f0c8c5}.role.partial{border-color:#ecd3a4}.pages{display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:10px}.page{padding:14px;border:1px solid var(--line);border-radius:12px}.page-head{display:flex;justify-content:space-between;gap:8px}.page h3{font-size:14px;margin:0}.page-head span{font-size:10px;color:var(--muted);max-width:50%;overflow:hidden;text-overflow:ellipsis}.page p{font-size:10px;color:var(--muted);margin:4px 0 10px}.chips{display:flex;flex-wrap:wrap;gap:4px}.chips i{font-style:normal;font-size:9px;padding:3px 6px;border-radius:999px;background:#eef2f8;color:#45536a}.chips i.hds{background:color-mix(in srgb,var(--accent) 12%,#fff);color:var(--accent)}.page>small{display:block;margin-top:9px;font-size:10px;color:var(--muted)}table{width:100%;border-collapse:collapse;font-size:11px}th,td{padding:9px;border-bottom:1px solid var(--line);text-align:left;vertical-align:top}th{color:var(--muted);font-weight:650}code{font-family:ui-monospace,SFMono-Regular,monospace;color:var(--accent)}.severity{text-transform:uppercase;font-size:9px;font-weight:750}.severity.high{color:var(--danger)}.severity.medium{color:var(--warning)}.severity.low{color:var(--success)}.boundary{margin-top:18px;padding:14px;border:1px solid #ecd3a4;border-radius:10px;background:#fff9ed;color:#755c20;font-size:11px}@media(max-width:720px){main{padding:18px 12px 40px}.hero{padding:22px}.hero h1{font-size:26px}.metrics{grid-template-columns:repeat(2,1fr)}.panel{padding:16px}table{font-size:10px}th:nth-child(3),td:nth-child(3){display:none}}
  </style></head><body><main><section class="hero"><div class="eyebrow">QualLens · Design Review</div><h1>${escapeHtml(profile.product)} 设计审阅</h1><p>${escapeHtml(profile.modules.join(' · ') || '当前产品')} · ${escapeHtml(profile.devices.join(' · '))}</p></section><section class="metrics"><div class="metric"><b>${profile.pages.length}</b><span>页面</span></div><div class="metric"><b>${profile.components.length}</b><span>组件</span></div><div class="metric"><b>${theme.baseColors}</b><span>颜色 Token</span></div><div class="metric"><b>${audit.findings.length}</b><span>设计发现</span></div></section><section class="panel"><h2>配色与主题</h2><div class="swatches">${swatches || '<p>未读取到颜色资源。</p>'}</div><div class="roles">${roles}</div></section><section class="panel"><h2>页面与组件</h2><div class="pages">${pages || '<p>未读取到页面路由。</p>'}</div></section><section class="panel"><h2>设计发现</h2>${findings ? `<table><thead><tr><th>级别</th><th>发现</th><th>位置</th><th>建议</th></tr></thead><tbody>${findings}</tbody></table>` : '<p>当前规则集未发现可确定的设计问题。</p>'}<div class="boundary">本报告只描述当前工程源码、资源与声明中可复核的事实和启发式候选；不替代真机、读屏、焦点、对比度、字体缩放、RTL 或 ATS 验收。</div></section></main></body></html>`;
}

/** Review-only task: reads the current product and emits an evidence-bounded report. */
export async function designReview(input: DesignReviewInput): Promise<QualityRun> {
  if (typeof input.projectRoot !== 'string' || !input.projectRoot.trim()) throw Error('INPUT: projectRoot');
  const devices = validDevices(input.devices);
  if (input.pages !== undefined && (!Array.isArray(input.pages) || input.pages.length > 64 || input.pages.some(page => typeof page !== 'string' || !page.trim()))) throw Error('DESIGN_PAGES');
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
  const tokens = readTokens(project.reader.files);
  const deviceTypes = modules.flatMap(module => module.deviceTypes);
  const resolvedDevices = input.devices?.length ? devices : deviceTypes.length ? [...new Set(deviceTypes)] : devices;
  const locales = [...new Set(project.reader.files.flatMap(file => {
    const match = /\/src\/main\/resources\/([^/]+)\/element\/[^/]+\.json$/.exec(file.file);
    return match && match[1] !== 'base' && match[1] !== 'dark' && match[1] !== '2in1-dark' ? [match[1]] : [];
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
  const run: QualityRun = { schemaVersion: SCHEMA_VERSION, runId: randomUUID(), taskType: 'design-review', producer: `core@${CORE_VERSION}`,
    projectId: contentHash(root), scope: project.reader.identities.map(file => file.file), inputHash: '',
    environment: { coreVersion: CORE_VERSION, rulesVersion: DESIGN_RULE_VERSION, product: product?.name ?? null,
      targetApi: product?.targetApi ?? null, compatibleApi: product?.compatibleApi ?? null, parserVersion: parser.sdkVersion,
      devices: resolvedDevices }, status: 'completed', startedAt, finishedAt: '', findings: [], evidence: [],
    missing: [...project.reader.missing, ...context.missing, ...context.errors], errors: [] };
  const audit = auditProject(run, project.reader.files, pages, parser, resolvedDevices);
  const theme = analyzeTheme(project.reader.files, profile, audit);
  const html = renderReviewHtml(profile, audit, theme);
  const markdown = renderReviewMarkdown(profile, audit, theme);
  const json = JSON.stringify({ schema: 'quallens.design-review/1.0', generatedAt: startedAt, profile, audit, theme }, null, 2);
  const summary = `设计审阅 · ${pages.length} 个页面 · ${theme.baseColors} 个颜色 Token · ${audit.findings.length} 项发现`;
  const inputHash = stableHash({ profile, audit: audit.rules, theme, files: project.reader.identities, rules: DESIGN_RULE_VERSION });
  run.inputHash = inputHash;
  run.environment.configurationHash = context.inputHash;
  run.environment.moduleScopeHash = stableHash(project.modules);
  run.evidence = project.reader.identities.slice(0, 500).map((file, index) => ({ id: `design-review-source-${index}`,
    source: file.file, sourceVersion: file.revision, contentHash: file.contentHash, inputHash, createdAt: startedAt,
    environment: { origin: file.origin, kind: file.kind }, result: 'read', missing: [] }));
  run.missing = [...new Set(run.missing)];
  if (run.missing.length) run.status = 'incomplete';
  const written = await writeManagedArtifacts(root, 'design-review', run.runId, [
    { name: 'design-review.html', role: 'html', contentType: 'text/html', content: html },
    { name: 'design-review.md', role: 'markdown', contentType: 'text/markdown', content: markdown },
    { name: 'design-review.json', role: 'json', contentType: 'application/json', content: json }
  ], input.signal);
  run.finishedAt = new Date().toISOString();
  const data: DesignReviewData = { schemaVersion: 'quallens.design-review/1.0', summary, profile, audit, theme,
    artifactsRoot: written.root, artifacts: written.artifacts, html, markdown, json };
  run.data = data;
  return run;
}

export { DESIGN_RULES, DESIGN_RULE_VERSION, DESIGN_STYLE_BASELINE };
