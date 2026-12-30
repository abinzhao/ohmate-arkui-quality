import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import JSON5 from 'json5';
import { CORE_VERSION, SCHEMA_VERSION, contentHash, stableHash,
  type BaselineFile, type BaselineSummary, type Finding, type QualityRun, type TextSnapshot } from '@quallens/contracts';
import { projectContext } from '../context.js';
import { readManagedArtifact, writeManagedArtifacts } from '../artifacts.js';
import { discoverParser, type ArkParser, type AstNode } from '../parser.js';
import { readQualityProject, type QualityForm } from '../quality-project.js';
import { navigationPages } from './navigation-pages.js';
import { qualityLimits, checkCancelled } from '../quality-inputs.js';
import { resolveQualityScope } from '../module-scope.js';
import { isTestPath } from '../test-files.js';
import { escapeHtml } from '../reports.js';
import { applyBaseline, baselineKey, readBaseline } from '../baseline.js';
import { DESIGN_GEOMETRY_EXCEPTIONS, DESIGN_RULES, DESIGN_RULE_VERSION, DESIGN_STYLE_BASELINE, DESIGN_VERIFICATION_MATRIX, designRule, designRuleReference } from './design-rules.js';
import { HARMONY_DESIGN_SYSTEM } from '../design-system/index.js';
import { DESIGN_EVIDENCE_RELATIVE_PATH } from './device.js';
import { MAX_EVIDENCE_BYTES, mergeDesignEvidence, normalizeDesignEvidence } from './evidence.js';
export { normalizeDesignEvidence } from './evidence.js';
import { DESIGN_DEVICES, platformDesignDevice } from './design-types.js';
import { selectDesignPages, type PageCandidate } from './page-selection.js';
import type { DesignAudit, DesignColorToken, DesignCoverageItem, DesignDevice, DesignFloatToken, DesignIssueGroup,
  DesignContract, DesignContractComparison, DesignEvidenceConclusion, DesignEvidenceFile,
  DesignPage, DesignProfile, DesignRecommendation, DesignRelationshipCoverageItem, DesignBreakpointCoverageItem,
  DesignReviewData, DesignReviewInput,
  DesignThemeAnalysis, DesignThemeRole, DesignTokenSet } from './design-types.js';

const DEFAULT_DEVICES: DesignDevice[] = ['phone', 'foldable', 'tablet', 'pc'];
const COMPONENT_NAMES = new Set(['Button', 'Text', 'Image', 'TextInput', 'TextArea', 'Search', 'Checkbox', 'Toggle',
  'Radio', 'Select', 'Slider', 'Progress', 'LoadingProgress', 'List', 'ListItem', 'Grid', 'GridItem', 'Scroll',
  'Swiper', 'Tabs', 'TabContent', 'Navigation', 'NavDestination', 'Row', 'Column', 'Stack', 'Flex', 'RelativeContainer',
  'Blank', 'Divider', 'SymbolGlyph', 'Web', 'Video', 'Refresh', 'WaterFlow', 'HdsNavigation', 'HdsNavDestination',
  'HdsTabs', 'HdsListItem', 'HdsListItemCard', 'HdsSideBar', 'HdsActionBar']);
const STATE_PATTERNS: [string, RegExp][] = [
  ['加载', /loading|isLoading|加载中|骨架/i], ['空态', /empty|no data|无数据|空态|暂无/i],
  ['错误', /error|failed|错误|失败/i], ['重试', /retry|重试/i], ['权限受限', /permission|denied|权限|拒绝/i],
  ['取消', /cancel|取消/i], ['能力不支持', /unsupported|not supported|不支持/i], ['处理中', /pending|processing|提交中|处理中/i]
];
const HEX = /#[0-9a-fA-F]{3,8}\b/g;
const SOURCE_COMPONENTS = new Set(['Button', 'Image', 'TextInput', 'TextArea', 'Search', 'Checkbox', 'Toggle', 'Radio',
  'SymbolGlyph', 'Text', 'Row', 'Column', 'Stack']);
const CUSTOM_INTERACTIVE = new Set(['Text', 'Row', 'Column', 'Stack', 'Image', 'SymbolGlyph']);
const MATERIAL_ARKUI_COMPONENTS = new Set(['Slider', 'Toggle', 'Select', 'Navigation']);
/** API 26 系统材质属性；background* 只声明在 advanced 组件上。 */
const SYSTEM_MATERIAL_PROPS = new Set(['systemMaterial', 'backgroundSystemMaterial', 'activatedBackgroundSystemMaterial']);
const SYSTEM_MATERIAL_ADVANCED = new Set(['Chip', 'ChipV2', 'ChipGroup', 'ChipGroupV2', 'SegmentButton',
  'SegmentButtonV2', 'SelectionMenu', 'Tabs', 'HdsNavigation', 'HdsTabs']);
const HDS_MATERIAL_HOSTS = new Set(['HdsNavigation', 'HdsTabs']);
const GRADED_MATERIAL_LEVELS = new Set(['EXQUISITE', 'GENTLE', 'SMOOTH', '0', '1', '2']);
const APPEARANCE_TOKEN = /(?:^|_)(red|blue|green|gray|grey|black|white|orange|purple|pink|yellow)(?:_|$)/i;

interface ModuleConfig { module: string; deviceTypes: string[]; pages: string[]; destinations: PageCandidate[] }

function validDevices(value: unknown): DesignDevice[] {
  if (value === undefined) return DEFAULT_DEVICES;
  if (!Array.isArray(value) || !value.length || value.length > DESIGN_DEVICES.length || new Set(value).size !== value.length ||
    !value.every((device): device is DesignDevice => DESIGN_DEVICES.some(candidate => candidate === device))) throw Error('DESIGN_DEVICES');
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

function lineOf(textValue: string, offset: number): number {
  return textValue.slice(0, Math.max(0, offset)).split('\n').length;
}

function pageForFile(file: string, pages: DesignPage[]): string[] {
  return pages.filter(page => page.file === file).map(page => page.title);
}

function parseColor(value: string): [number, number, number] | undefined {
  const hex = value.replace('#', '');
  if (![6, 8].includes(hex.length)) return undefined;
  const alpha = hex.length === 8 ? Number.parseInt(hex.slice(0, 2), 16) : 255;
  if (alpha !== 255) return undefined;
  const offset = hex.length === 8 ? 2 : 0;
  return [Number.parseInt(hex.slice(offset, offset + 2), 16), Number.parseInt(hex.slice(offset + 2, offset + 4), 16),
    Number.parseInt(hex.slice(offset + 4, offset + 6), 16)];
}

function luminance(color: [number, number, number]): number {
  const values = color.map(value => {
    const channel = value / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * values[0] + 0.7152 * values[1] + 0.0722 * values[2];
}

export function contrastRatio(foreground: string, background: string): number | undefined {
  const a = parseColor(foreground), b = parseColor(background);
  if (!a || !b) return undefined;
  const first = luminance(a), second = luminance(b);
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
}

function placeholders(value: string): string[] {
  return [...value.matchAll(/%(?:\d+\$)?[sdif]/g)].map(match => match[0].replace(/^\d+\$/, '%')).sort();
}

function detectPageStates(value: string): string[] {
  const states = ['正常', ...STATE_PATTERNS.filter(([, pattern]) => pattern.test(value)).map(([name]) => name)];
  return states.length === 1 ? ['正常', '待确认'] : states;
}

async function readModules(files: TextSnapshot[], reader: { missing: string[]; read(relative: string, required?: boolean): Promise<Buffer | undefined> }) {
  const modules: ModuleConfig[] = [];
  for (const snapshot of files.filter(file => /\/src\/main\/module\.json5$/.test(file.file))) {
    const value = record(JSON5.parse(snapshot.text));
    const module = record(value?.module);
    if (!module) continue;
    const modulePath = snapshot.file.slice(0, -'/src/main/module.json5'.length);
    const deviceTypes = Array.isArray(module.deviceTypes) ? module.deviceTypes.filter((item): item is string =>
      platformDesignDevice(item) !== undefined) : [];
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
    const destinations: PageCandidate[] = [];
    const router = typeof module.routerMap === 'string' ? /^\$profile:([\w-]+)$/.exec(module.routerMap)?.[1] : undefined;
    if (router) {
      const bytes = await reader.read(modulePath + '/src/main/resources/base/profile/' + router + '.json', true);
      if (bytes) {
        let routes: unknown;
        try { routes = record(JSON5.parse(bytes.toString('utf8')))?.routerMap; }
        catch { reader.missing.push(modulePath + ': routerMap 解析失败'); }
        if (!Array.isArray(routes)) reader.missing.push(modulePath + ': 未取得 routerMap 路由数组');
        for (const row of Array.isArray(routes) ? routes : []) {
          if (typeof row?.name !== 'string' || typeof row.pageSourceFile !== 'string') continue;
          const file = path.posix.join(modulePath, row.pageSourceFile);
          if (file.startsWith(modulePath + '/src/main/ets/')) destinations.push({ module: modulePath, file, route: row.name,
            source: 'router-map', container: 'destination', component: typeof row.buildFunction === 'string' ? row.buildFunction : undefined });
        }
      }
    }
    modules.push({ module: modulePath, deviceTypes, pages, destinations });
  }
  return modules;
}

function collectPages(files: TextSnapshot[], modules: ModuleConfig[], forms: QualityForm[], selectors: string[] | undefined, parser: ArkParser) {
  const byFile = new Map(files.map(snapshot => [snapshot.file, snapshot]));
  const candidates: PageCandidate[] = [];
  const routingGaps: string[] = [];
  const cards = new Set<string>();
  for (const form of forms) {
    if (!form.config) continue;
    try {
      const rows = JSON.parse(form.config.text)?.forms;
      for (const row of Array.isArray(rows) ? rows : []) if (typeof row?.src === 'string')
        cards.add(path.posix.join(form.module, 'src/main', row.src));
    } catch { /* 无效配置由卡片检查报告。 */ }
  }
  for (const mod of modules) candidates.push(...mod.destinations.filter(d => byFile.has(d.file)));
  for (const module of modules) for (const route of module.pages) {
    const file = pageFile(module.module, route);
    if (byFile.has(file)) candidates.push({ module: module.module, route, file, source: 'route',
      container: route === module.pages[0] ? 'root' : 'destination' });
  }
  for (const snapshot of files.filter(file => file.file.endsWith('.ets') && /@Entry\b/.test(file.text))) {
    const parsed = parser.parse(snapshot.file, snapshot.text);
    let entryName = '';
    walk(parser, parsed, node => {
      if (!entryName && node.kind === parser.SyntaxKind.StructDeclaration && node.name &&
        decorators(parser, node, parsed).includes('Entry')) entryName = astText(node.name, parsed);
    });
    if (!entryName) continue;
    const module = snapshot.file.split('/src/')[0]!;
    candidates.push({ module, route: entryName, file: snapshot.file, source: 'entry',
      container: cards.has(snapshot.file) ? 'form' : 'undeclared' });
    if (snapshot.text.includes('navDestination')) {
      const navigation = navigationPages(parser, parsed, snapshot.file, module, byFile);
      candidates.push(...navigation.pages);
      routingGaps.push(...navigation.missing);
    }
  }
  const { selected, selection } = selectDesignPages(candidates, selectors);
  const pages: DesignPage[] = selected.map(candidate => {
    const snapshot = byFile.get(candidate.file)!;
    const ast = parser.parse(snapshot.file, snapshot.text);
    const names = new Set<string>();
    const component = candidate.component && ast.statements.find((s: AstNode) => s.name && astText(s.name, ast) === candidate.component);
    if (!ast.parseDiagnostics.length) walk(parser, component || ast, node => {
      const name = componentName(parser, node, ast);
      if (name && COMPONENT_NAMES.has(name)) names.add(name);
    });
    const components = [...names].filter(name => !name.startsWith('Hds')).sort();
    const hdsComponents = [...names].filter(name => name.startsWith('Hds')).sort();
    const states = detectPageStates(snapshot.text);
    return { id: stableHash([candidate.module, candidate.route, candidate.file]).slice(0, 16),
      title: titleOfRoute(candidate.route), route: candidate.route, module: candidate.module, file: candidate.file,
      components, hdsComponents, states, source: candidate.source, container: candidate.container, component: candidate.component };
  });
  return { pages, selection, routingGaps: !selectors || selection.unmatched.length ? routingGaps : [] };
}

/** A bare design id resolves to that UI design's contract artifact. */
async function resolveContractPath(root: string, requested: string): Promise<string> {
  if (!/^[A-Za-z0-9-]{8,128}$/.test(requested)) return requested;
  const candidate = `.quallens/artifacts/ui-design/${requested}/design-contract.json`;
  const stat = await fs.stat(path.join(root, candidate)).catch(() => undefined);
  return stat?.isFile() ? candidate : requested;
}

async function readProjectJson(root: string, requested: string, maxBytes: number, code: string): Promise<unknown> {
  const absolute = path.resolve(root, requested);
  const relative = path.relative(root, absolute);
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) throw Error(`${code}: 路径必须位于工程内`);
  const stat = await fs.lstat(absolute).catch(() => undefined);
  if (!stat || stat.isSymbolicLink() || !stat.isFile()) throw Error(`${code}: 需要工程内普通文件`);
  if (stat.size > maxBytes) throw Error(`${code}: 文件超过 ${Math.round(maxBytes / 1024)} KiB 上限`);
  try { return JSON.parse(await fs.readFile(absolute, 'utf8')); } catch { throw Error(`${code}: 不是合法 JSON`); }
}

/** Accepts a design contract or a ui-design spec JSON; both reduce to declared pages. */
export function normalizeDesignContract(value: unknown): DesignContract {
  const item = record(value);
  if (!item) throw Error('DESIGN_CONTRACT: 合同必须是 JSON 对象');
  const schema = text(item.schema);
  let rawPages: unknown[] | undefined;
  if (schema === 'quallens.design-contract/1.0') rawPages = Array.isArray(item.pages) ? item.pages : undefined;
  else if (schema === 'quallens.ui-design/1.0') {
    const document = record(item.document);
    rawPages = Array.isArray(document?.pages) ? document.pages : Array.isArray(item.pages) ? item.pages : undefined;
  }
  if (!rawPages || !rawPages.length || rawPages.length > 64) throw Error('DESIGN_CONTRACT: 需要 1–64 个页面');
  const strings = (value: unknown, limit: number) => Array.isArray(value)
    ? value.filter(entry => typeof entry === 'string' && entry.trim()).map(entry => String(entry).trim()).slice(0, limit) : [];
  const pages = rawPages.map(raw => {
    const page = record(raw);
    const title = text(page?.title) || text(page?.id);
    if (!title) throw Error('DESIGN_CONTRACT: 页面缺少 title');
    const route = text(page?.route), pageType = text(page?.pageType);
    const states = strings(page?.states, 12);
    const components = [...new Set([...strings(page?.componentHints, 24), ...strings(page?.components, 24)])];
    return { title, ...(route ? { route } : {}), ...(pageType ? { pageType } : {}),
      ...(states.length ? { states } : {}), ...(components.length ? { components } : {}) };
  });
  const devices = strings(item.devices, 7), selectedRules = strings(item.selectedRules, 64);
  const naJustifications = Array.isArray(item.naJustifications) ? item.naJustifications.flatMap(raw => {
    const entry = record(raw), ruleId = text(entry?.ruleId);
    return ruleId ? [{ ruleId, reason: text(entry?.reason) }] : [];
  }).slice(0, 64) : [];
  const title = text(item.title);
  return { schema: 'quallens.design-contract/1.0', ...(title ? { title } : {}),
    ...(devices.length ? { devices } : {}), pages,
    ...(selectedRules.length ? { selectedRules } : {}), ...(naJustifications.length ? { naJustifications } : {}) };
}

export async function readDesignContract(root: string, requested: string): Promise<DesignContract> {
  return normalizeDesignContract(await readProjectJson(root, await resolveContractPath(root, requested), 512 * 1024, 'DESIGN_CONTRACT'));
}

function compareContract(contract: DesignContract, profile: DesignProfile): DesignContractComparison {
  const matchedPages: string[] = [], missingPages: string[] = [], used = new Set<string>();
  const uncheckedPages: string[] = [];
  const missingStates: DesignContractComparison['missingStates'] = [];
  const missingComponents: DesignContractComparison['missingComponents'] = [];
  for (const page of contract.pages) {
    const found = (page.route ? profile.pages.find(item => item.route === page.route) : undefined) ??
      profile.pages.find(item => item.title === page.title) ??
      profile.pages.find(item => item.title.toLowerCase() === page.title.toLowerCase());
    if (!found) {
      // 显式选页和页面上限都限制了本轮观察，不能用“未查”证明“未实现”。
      if (profile.pageSelection?.requested !== undefined || profile.pageSelection?.omitted) uncheckedPages.push(page.title);
      else missingPages.push(page.title);
      continue;
    }
    matchedPages.push(page.title);
    used.add(found.id);
    const absentStates = (page.states ?? []).filter(state => !found.states.includes(state));
    if (absentStates.length) missingStates.push({ page: page.title, states: absentStates });
    const known = new Set([...found.components, ...found.hdsComponents]);
    const absentComponents = (page.components ?? []).filter(name => !known.has(name));
    if (absentComponents.length) missingComponents.push({ page: page.title, components: absentComponents });
  }
  return { matchedPages, missingPages, extraPages: profile.pages.filter(page => !used.has(page.id)).map(page => page.title),
    missingStates, missingComponents, ...(uncheckedPages.length ? { uncheckedPages } : {}),
    naWithoutReason: (contract.naJustifications ?? []).filter(item => !item.reason).map(item => item.ruleId) };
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
    return { role, ...(token ? { token: token.name, value: token.value,
      ...(/^[a-zA-Z][a-zA-Z0-9_]{0,127}$/.test(token.name) ? { resourceName: token.name } : {}),
      ...(token.dark ? { dark: token.dark } : {}) } : {}),
      status: token ? token.dark ? 'checked' : 'partial' : 'missing' };
  });
  return { baseColors: colors.length, darkColors: colors.filter(color => !!color.dark).length, missingDark,
    semanticRoles: roles, hardcodedColorCount: audit.findings.filter(finding => finding.ruleId === 'DESIGN-HARDCODED-COLOR').length,
    colorFiles };
}

function matchDeviceEvidence(entries: NonNullable<DesignEvidenceFile['entries']>, devices: DesignDevice[],
  sourceHash: string, contractHash: string | undefined) {
  const byId = new Map<string, typeof entries>();
  for (const entry of entries) {
    const group = byId.get(entry.id) ?? [];
    group.push(entry);
    byId.set(entry.id, group);
  }
  return (id: string): { evidence?: typeof entries[number]; evidenceGap?: string } => {
    const candidates = byId.get(id);
    if (!candidates?.length) return {};
    const scoped = candidates.filter(entry => entry.sourceHash === sourceHash && entry.contractHash === contractHash);
    if (!scoped.length) return { evidenceGap: '已有证据未绑定本次源码或设计合同，或对应的输入已变更。' };
    const applicable = scoped.filter(entry => entry.device && entry.deviceType && devices.includes(entry.deviceType) &&
      entry.recordedAt && ['runtime', 'device', 'cross-device'].includes(entry.level));
    if (!applicable.length) return { evidenceGap: '已有证据缺少匹配的目标设备、采集时间或运行验证级别。' };
    const results = mergeDesignEvidence(undefined, applicable);
    const absent = devices.filter(device => !results.some(entry => entry.deviceType === device));
    const failed = results.find(entry => entry.conclusion === 'failed');
    const pending = results.find(entry => entry.conclusion === 'unverified');
    const gap = [absent.length ? `缺少目标设备证据：${absent.join('、')}。` : '',
      pending ? pending.note || '已有设备或验证条件尚未验证。' : ''].filter(Boolean).join(' ');
    if (failed) return { evidence: failed, ...(gap ? { evidenceGap: gap } : {}) };
    return gap ? { evidenceGap: gap } : { evidence: results[0] };
  };
}

async function compareDesignReview(root: string, previous: string, comparisonKey: string,
  eligible: boolean, findings: Finding[]): Promise<NonNullable<DesignAudit['comparison']>> {
  if (typeof previous !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(previous))
    throw Error('DESIGN_PREVIOUS: 需要同工程审阅任务 ID');
  const unavailable = (reason: string) => ({ previous, available: false as const, reason });
  if (!eligible) return unavailable('本次审阅不完整或使用了抑制基线。');
  const relative = `.quallens/artifacts/design-review/${previous}/design-review.json`;
  try {
    const target = path.join(root, relative);
    if (await fs.realpath(target) !== target) return unavailable('旧审阅报告路径不可用。');
    const value = record(await readProjectJson(root, relative, 32 * 1024 * 1024, 'DESIGN_PREVIOUS'));
    const prior = value?.schema === 'quallens.design-review/1.0' && value.runId === previous &&
      value.comparisonKey === comparisonKey && value.comparisonEligible === true ? record(value.audit)?.findings : null;
    if (!Array.isArray(prior)) return unavailable('旧审阅缺少身份、结果不完整，或页面、设备、规则及合同不同。');
    const remaining = new Map<string, number>();
    for (const raw of prior) {
      const item = record(raw);
      if (typeof item?.ruleId !== 'string' || typeof item.file !== 'string' || typeof item.message !== 'string')
        return unavailable('旧审阅的发现无效。');
      const key = baselineKey({ ruleId: item.ruleId, file: item.file, message: item.message });
      remaining.set(key, (remaining.get(key) ?? 0) + 1);
    }
    let open = 0;
    for (const item of findings) {
      const key = baselineKey(item), count = remaining.get(key) ?? 0;
      if (count) { open++; remaining.set(key, count - 1); }
    }
    return { previous, available: true, fresh: findings.length - open, open,
      absent: [...remaining.values()].reduce((total, count) => total + count, 0) };
  } catch { return unavailable('旧审阅不存在或无法读取。'); }
}

function comparisonLabel(comparison: NonNullable<DesignAudit['comparison']>): string {
  return comparison.available
    ? `新增 ${comparison.fresh} · 仍存在 ${comparison.open} · 本次未检出 ${comparison.absent}。未检出不表示已复验修复。`
    : `无法对照：${comparison.reason}`;
}

function auditProject(run: QualityRun, files: TextSnapshot[], pages: DesignPage[], parser: ArkParser,
  devices: DesignDevice[], tokens: DesignTokenSet, profile: DesignProfile,
  options: { sourceHash: string; baseline?: BaselineFile; evidence?: DesignEvidenceFile; contract?: DesignContract }): DesignAudit {
  const dimensions = new Map<string, DesignAudit['dimensions'][number]>();
  const dimensionTitles: Record<string, string> = { tokens: '设计 Token', theme: '深浅色与主题', state: '状态管理',
    accessibility: '无障碍与可操作性', visual: '视觉语义', globalization: '全球化与 RTL', responsive: '响应式与多端',
    motion: '动效节奏', states: '页面状态覆盖', structure: '页面结构与系统表面', interaction: '多输入与焦点',
    performance: '列表与性能', privacy: '共享与隐私', geometry: '几何与关系' };
  const dim = (id: string, title: string) => {
    let value = dimensions.get(id);
    if (!value) { value = { id, title, status: 'missing', findingIds: [], missing: [], ruleIds: [], groupCount: 0 };
      dimensions.set(id, value); }
    return value;
  };
  for (const rule of DESIGN_RULES) {
    const value = dim(rule.dimension, dimensionTitles[rule.dimension] ?? rule.dimension);
    if (value.ruleIds && !value.ruleIds.includes(rule.id)) value.ruleIds.push(rule.id);
  }
  const checked = new Set<string>();
  const componentRanges = new Map<string, { name: string; start: number; end: number }[]>();
  const evaluatedRules = new Map<string, Set<string>>();
  const rtlDeclared = profile.locales.some(locale => /^(?:ar|fa|he|iw|ur|ps|yi|ug|sd|dv|ckb)(?:[-_]|$)/i.test(locale));
  let rtlCandidates = 0;
  // 几何规则是静态近似：同一文件同一规则最多保留 3 条，避免长页面刷屏并保持可复核。
  const geometryCount = new Map<string, number>();
  const addGeometry = (ruleId: string, snapshot: TextSnapshot, start: number, end: number, message: string,
    suggestion: string, confidence: number) => {
    const key = `${ruleId}:${snapshot.file}`, count = geometryCount.get(key) ?? 0;
    if (count >= 3) return;
    geometryCount.set(key, count + 1);
    add(ruleId, snapshot, start, end, message, suggestion, confidence);
  };
  const mark = (ruleId: string, file?: string) => {
    const filesForRule = evaluatedRules.get(ruleId) ?? new Set<string>();
    if (file) filesForRule.add(file);
    evaluatedRules.set(ruleId, filesForRule);
  };
  /** Records that a rule's trigger construct exists in a file, independent of the outcome. */
  const applicable = (ruleId: string, file: string) => mark(ruleId, file);
  const add = (ruleId: string, snapshot: TextSnapshot, start: number, end: number, message: string,
    suggestion: string, confidence = 0.8) => {
    mark(ruleId, snapshot.file);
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
    if (/@(?:State|Prop|Link|ObjectLink|Observed|Watch|Local|Param|Event|Provider|Consumer|Monitor|Computed|ComponentV2|Require|Once|Track)\b/.test(source))
      applicable('DESIGN-V1-STATE', snapshot.file);
    for (const match of source.matchAll(/@(State|Prop|Link|ObjectLink|Observed|Watch)\b/g))
      add('DESIGN-V1-STATE', snapshot, match.index!, match.index! + match[0].length,
        `使用 V1 状态装饰器 ${match[0]}`, '新增代码使用 @ComponentV2/@Local/@Param/@Event；迁移存量代码前先建立 V1/V2 边界。', 0.95);
    if (/\.fontSize\(/.test(source)) {
      applicable('DESIGN-FONT-SCALE', snapshot.file);
      applicable('DESIGN-FONT-MINIMUM', snapshot.file);
      applicable('DESIGN-TYPE-SCALE', snapshot.file);
    }
    // ArkUI 的无单位 fontSize 默认是 fp，会跟随系统字体缩放；只有显式 vp/px 才是固定布局单位。
    for (const match of source.matchAll(/\.fontSize\(\s*(['"]?)(\d+(?:\.\d+)?)(vp|px)\1\s*\)/g))
      if (!/^\s*\$r\(/.test(source.slice(match.index!, match.index! + 40)))
        add('DESIGN-FONT-SCALE', snapshot, match.index!, match.index! + match[0].length,
          '字号使用固定数值，可能不跟随系统字体缩放', '优先使用系统排版资源或 fp，并用大字体验证换行、截断和操作可达性。', 0.75);
    for (const match of source.matchAll(/\.fontSize\(\s*(\d+(?:\.\d+)?)\s*\)/g)) {
      const size = Number(match[1]);
      const failing = devices
        .map(device => ({ device, minimum: DESIGN_STYLE_BASELINE.fontMinimums[device] ?? 8 }))
        .filter(item => size < item.minimum);
      if (failing.length) {
        const minimum = Math.max(...failing.map(item => item.minimum));
        add('DESIGN-FONT-MINIMUM', snapshot, match.index!, match.index! + match[0].length,
          `字号 ${size} 低于 ${failing.map(item => item.device).join('、')} 的最低可读字号 ${minimum}`,
          `按目标设备把正文/说明字号提升到至少 ${minimum}fp，并验证大字缩放。`, 0.8);
      }
      if (!DESIGN_STYLE_BASELINE.typeScale.some(value => value === size))
        add('DESIGN-TYPE-SCALE', snapshot, match.index!, match.index! + match[0].length,
          `字号 ${size} 不在内置字阶中`, '使用内置字阶或系统排版资源；确需例外时记录设计理由并验证缩放。', 0.55);
    }
    if (/\.(?:padding|margin)\(/.test(source)) applicable('DESIGN-SPACING-GRID', snapshot.file);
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
    if (/\.(?:width|height)\(/.test(source)) applicable('DESIGN-FIXED-DIMENSION', snapshot.file);
    for (const match of source.matchAll(/\.(width|height)\(\s*(\d+(?:\.\d+)?)(?:vp)?\s*\)/g)) {
      const value = Number(match[2]);
      if (match[1] === 'width' && value > 320 || match[1] === 'height' && value > 480)
        add('DESIGN-FIXED-DIMENSION', snapshot, match.index!, match.index! + match[0].length,
          `${match[1]} 使用固定 ${value}vp`, '改用百分比、栅格、constraintSize 或断点布局，并验证窄窗与分屏。', 0.6);
    }
    // 几何关系：圆角尺度、嵌套圆角、组内/组间间距、操作列、发丝线、图标光学。
    if (/\.borderRadius\(/.test(source)) {
      applicable('DESIGN-RADIUS-SCALE', snapshot.file);
      applicable('DESIGN-RADIUS-NESTED', snapshot.file);
      const radiusScale = DESIGN_GEOMETRY_EXCEPTIONS.radiusScale, nested = DESIGN_GEOMETRY_EXCEPTIONS.radiusNested;
      for (const match of source.matchAll(/\.borderRadius\(\s*(\d+(?:\.\d+)?)(?:vp)?\s*\)/g)) {
        const value = Number(match[1]);
        if (!(radiusScale.allowed as readonly number[]).includes(value) && value < radiusScale.capsuleAtLeast)
          addGeometry('DESIGN-RADIUS-SCALE', snapshot, match.index!, match.index! + match[0].length,
            `圆角 ${value}vp 不在项目尺度 4/8/12/16/20/32 内`, '按角色选择圆角尺度；确需例外时记录设计理由并保持同角色一致。', 0.6);
      }
      const radii = [...source.matchAll(/\.borderRadius\(\s*(\d+(?:\.\d+)?)(?:vp)?\s*\)/g)];
      for (let index = 0; index < radii.length - 1; index++) {
        const outerMatch = radii[index]!, innerMatch = radii[index + 1]!;
        const outer = Number(outerMatch[1]), inner = Number(innerMatch[1]);
        // Only directly adjacent radius calls form a parent/child pair; scanning
        // forward instead of consuming keeps later valid pairs visible.
        const segment = source.slice(outerMatch.index! + outerMatch[0].length, innerMatch.index!);
        const padding = /\.padding(?:Top|Bottom|Left|Right)?\(\s*(\d+(?:\.\d+)?)(?:vp)?\s*\)/.exec(segment);
        if (!padding || segment.length > 800) continue;
        const inset = Number(padding[1]);
        const eligible = outer >= nested.minOuter && outer <= nested.maxOuter && inner > 0 && inner < radiusScale.capsuleAtLeast;
        if (eligible && outer - inset >= 0 && inner > outer - inset)
          addGeometry('DESIGN-RADIUS-NESTED', snapshot, outerMatch.index!, innerMatch.index! + innerMatch[0].length,
            `父圆角 ${outer}vp、内缩 ${inset}vp 时子圆角 ${inner}vp 超过 ${outer - inset}vp（静态近似，需人工确认）`,
            '使用内圆角 = max(0, 外圆角 − 内缩)，内缩取实际 padding 或留白。', 0.35);
      }
    }
    if (/\.space\(/.test(source) && /\.margin\(\s*\{[^}]*\btop\s*:/.test(source)) {
      applicable('DESIGN-SPACING-RELATION', snapshot.file);
      const relation = DESIGN_GEOMETRY_EXCEPTIONS.spacingRelation;
      let reported = false;
      for (const match of source.matchAll(/\.space\(\s*(\d+(?:\.\d+)?)(?:vp)?\s*\)/g)) {
        if (reported) break;
        const group = Number(match[1]), windowText = source.slice(match.index!, match.index! + 1200);
        if (group < relation.minGroup) continue;
        for (const margin of windowText.matchAll(/\.margin\(\s*\{[^}]*\btop\s*:\s*(\d+(?:\.\d+)?)/g)) {
          const between = Number(margin[1]);
          if (between >= relation.minBetween && between < group) {
            addGeometry('DESIGN-SPACING-RELATION', snapshot, match.index!, match.index! + match[0].length,
              `组内间距 ${group}vp 大于组间顶部间距 ${between}vp（静态近似，需人工确认）`,
              '让组内间距小于组间间距，用统一间距 Token 表达分组层级。', 0.35);
            reported = true; break;
          }
        }
      }
    }
    if (/\b(?:Row|Flex)\s*\(/.test(source) && /\bButton\s*\(/.test(source)) {
      applicable('DESIGN-ACTION-COLUMN', snapshot.file);
      let reported = false;
      for (const block of source.matchAll(/\b(?:Row|Flex)\s*\([^)]*\)\s*\{([\s\S]{0,1600}?)\n\s*\}/g)) {
        if (reported) break;
        const body = block[1];
        if ([...body.matchAll(/\bButton\s*\(/g)].length < 2 || /\.layoutWeight\(\s*1/.test(body)) continue;
        const widths = [...new Set([...body.matchAll(/\.width\(\s*(\d+(?:\.\d+)?)/g)].map(item => Number(item[1])))];
        const spread = widths.length > 1 ? Math.max(...widths) - Math.min(...widths) : 0;
        if (spread > DESIGN_GEOMETRY_EXCEPTIONS.actionColumn.tolerance) {
          addGeometry('DESIGN-ACTION-COLUMN', snapshot, block.index!, block.index! + block[0].length,
            `同一操作行按钮宽度不一致（${widths.slice(0, 4).join('/')}vp）`,
            '重复操作使用统一宽度或 layoutWeight；按内容定宽时保持同列对齐。', 0.4);
          reported = true;
        }
      }
    }
    if (/Divider\s*\(|\.borderWidth\(/.test(source)) {
      applicable('DESIGN-HAIRLINE', snapshot.file);
      for (const match of source.matchAll(/\.borderWidth\(\s*(\d+(?:\.\d+)?)(?:vp)?\s*\)/g))
        if (Number(match[1]) > DESIGN_GEOMETRY_EXCEPTIONS.hairline.maxBorderWidth)
          addGeometry('DESIGN-HAIRLINE', snapshot, match.index!, match.index! + match[0].length,
            `边框 ${match[1]}vp 超过 1vp 发丝线；中性分隔线需收细`,
            '中性边框使用 1px 发丝线；强调层用 elevation 或语义色，不加粗描边。', 0.45);
      for (const match of source.matchAll(/Divider\s*\([^)]*\)[\s\S]{0,80}?\.strokeWidth\(\s*(\d+(?:\.\d+)?)(?:vp)?\s*\)/g))
        if (Number(match[1]) > 1)
          addGeometry('DESIGN-HAIRLINE', snapshot, match.index!, match.index! + match[0].length,
            `分隔线 ${match[1]}vp 超过 1vp 发丝线`,
            '中性分隔线使用 1px；需要强调时使用语义色或留白，不加粗。', 0.45);
    }
    if (/\b(?:SymbolGlyph|Image)\s*\(/.test(source)) {
      applicable('DESIGN-ICON-OPTICAL', snapshot.file);
      const optical = DESIGN_GEOMETRY_EXCEPTIONS.iconOptical;
      const textSizes = [...new Set([...source.matchAll(/\.fontSize\(\s*(\d+(?:\.\d+)?)(?:vp|fp)?\s*\)/g)]
        .map(item => Number(item[1])))];
      let reported = false;
      for (const match of source.matchAll(/\b(?:SymbolGlyph|Image)\s*\([^)]*\)[\s\S]{0,240}?\.(?:fontSize|width|height)\(\s*(\d+(?:\.\d+)?)(?:vp|fp)?\s*\)/g)) {
        if (reported) break;
        const size = Number(match[1]);
        // Hero images and avatars (often 40–100vp) are not inline icons; only
        // compare the inline icon range against the adjacent text line height.
        if (size < 12 || size > 32) continue;
        if (!textSizes.length || textSizes.some(value => {
          const lineHeight = value * 1.4;
          return size / lineHeight >= optical.minRatio && size / lineHeight <= optical.maxRatio;
        })) continue;
        addGeometry('DESIGN-ICON-OPTICAL', snapshot, match.index!, match.index! + match[0].length,
          `图标尺寸 ${size}vp/fp 与文件内文字字号（${textSizes.slice(0, 4).join('/')}）不匹配（静态近似，需人工确认）`,
          '图标尺寸跟随文字角色选择；同一行内保持统一视觉重量和基线。', 0.3);
        reported = true;
      }
    }
    if (/\b(?:Text|Button|SymbolGlyph|Image)\(/.test(source)) applicable('DESIGN-EMOJI-ICON', snapshot.file);
    for (const match of source.matchAll(/[\u{1F300}-\u{1FAFF}]/gu))
      add('DESIGN-EMOJI-ICON', snapshot, match.index!, match.index! + match[0].length,
        '界面使用 Emoji 作为图标', '改用 HarmonyOS Symbol、HDS 图标或项目媒体资源，并提供无障碍名称。', 0.7);
    if (rtlDeclared && /\.(?:margin|padding|position|offset)\(/.test(source)) applicable('DESIGN-RTL-DIRECTION', snapshot.file);
    for (const match of source.matchAll(/\.(?:margin|padding|position|offset)\(\s*\{[^}]*\b(?:left|right)\s*:/g)) {
      if (!rtlDeclared) { rtlCandidates++; continue; }
      add('DESIGN-RTL-DIRECTION', snapshot, match.index!, match.index! + match[0].length,
        '布局使用固定左右方向属性', '核对 RTL 阅读顺序；需要随语言翻转时使用 start/end 或本地化边距。', 0.55);
    }
    if (/\b(?:width|height|windowWidth|windowHeight)\s*(?:<|<=|>|>=)/.test(source)) applicable('DESIGN-HARDCODED-BREAKPOINT', snapshot.file);
    for (const match of source.matchAll(/\b(?:width|height|windowWidth|windowHeight)\s*(?:<|<=|>|>=)\s*(600|840|1200|1600)\b/g))
      add('DESIGN-HARDCODED-BREAKPOINT', snapshot, match.index!, match.index! + match[0].length,
        `页面直接使用 ${match[1]} 断点数值`, '使用 WidthBreakpoint/HeightBreakpoint 或统一 BreakpointType，并覆盖目标窗口。', 0.55);
    if (/\.animationDuration\(|animateTo\s*\(|\.animation\s*\(|\.transition\s*\(/.test(source)) applicable('DESIGN-LONG-MOTION', snapshot.file);
    for (const match of source.matchAll(/\.animationDuration\(\s*(\d+)\s*\)/g))
      if (Number(match[1]) > 500) add('DESIGN-LONG-MOTION', snapshot, match.index!, match.index! + match[0].length,
        `动画时长 ${match[1]}ms 超过内部审查阈值`, '结合任务目的、设备和减弱动效设置核对；500ms 不是平台硬限制。', 0.55);
    if (/(?:uiMaterial|hdsMaterial)\s*\(/.test(source)) applicable('DESIGN-IMMERSIVE-MATERIAL', snapshot.file);
    const materialCalls = [...source.matchAll(/(?:uiMaterial|hdsMaterial)\s*\(/g)];
    if (materialCalls.length) {
      applicable('DESIGN-MATERIAL-BUDGET', snapshot.file);
      if (materialCalls.length > 3) add('DESIGN-MATERIAL-BUDGET', snapshot, materialCalls[3].index!, materialCalls[3].index! + 12,
        `同一文件使用 ${materialCalls.length} 处材质`, '收敛材质面积与层数；列表项改用稳定语义背景，必要时按需开启材质。', 0.5);
      if (/\b(?:ForEach|LazyForEach|Repeat|ListItem)\s*\(/.test(source))
        add('DESIGN-MATERIAL-BUDGET', snapshot, materialCalls[0].index!, materialCalls[0].index! + 12,
          '材质出现在列表或重复渲染结构附近', '列表项重复采样会放大功耗；改用稳定语义背景并只在必要时开启材质。', 0.45);
      if (/\b(?:Video|ImageAnimator|MovingPhotoView)\s*\(/.test(source)) {
        applicable('DESIGN-MATERIAL-DYNAMIC-SAMPLE', snapshot.file);
        add('DESIGN-MATERIAL-DYNAMIC-SAMPLE', snapshot, materialCalls[0].index!, materialCalls[0].index! + 12,
          '文件同时包含材质与动态内容，播放期间可能持续采样背景', '动态内容上使用稳定底板或按需控制材质，避免常驻高成本采样。', 0.45);
      }
      if (/uiMaterial\s*\(/.test(source) && (profile.targetApi ?? 0) > 0 && (profile.targetApi ?? 0) < 26)
        add('DESIGN-MATERIAL-SCOPE', snapshot, source.search(/uiMaterial\s*\(/), source.search(/uiMaterial\s*\(/) + 10,
          `目标 SDK ${profile.targetApi} 低于沉浸材质要求的 26`, '提升 targetSDKVersion 到 26 或改用不依赖材质的表达，并保留普通背景降级。', 0.8);
    }
    const asyncSubmit = /\.on(?:Click|Submit)\(\s*(?:async\s*)?\([^)]*\)\s*=>\s*\{[\s\S]{0,400}?\b(?:await|createHttp|fetch|rpc|axios)\b/.test(source);
    if (asyncSubmit) {
      applicable('DESIGN-SUBMIT-IN-FLIGHT', snapshot.file);
      if (!/(?:isLoading|loading|submitting|pending|inFlight|disabled)\b/i.test(source))
        add('DESIGN-SUBMIT-IN-FLIGHT', snapshot, source.search(/\.on(?:Click|Submit)\(/), source.search(/\.on(?:Click|Submit)\(/) + 12,
          '异步提交回调未发现处理中或防重复状态线索', '提交时进入真实处理中状态并禁用入口；受理与最终结果分开呈现。', 0.45);
    }
    if (/(?:uiMaterial|hdsMaterial)\s*\(/.test(source) &&
        !/(?:getSystemMaterialTypes|materialSupported|supportsMaterial|isSupported|fallback)/i.test(source))
      add('DESIGN-IMMERSIVE-MATERIAL', snapshot, source.search(/(?:uiMaterial|hdsMaterial)\s*\(/), source.length,
        '使用沉浸材质但未发现能力查询或降级线索', '先查询材质能力与支持区域，并提供稳定语义背景和普通反馈降级。', 0.55);
    if (/(?:animateTo\s*\(|\.animation\s*\(|\.transition\s*\(|geometryTransition\s*\()/.test(source)) applicable('DESIGN-MOTION-REDUCED', snapshot.file);
    if (/(?:animateTo\s*\(|\.animation\s*\(|\.transition\s*\(|geometryTransition\s*\()/.test(source) &&
        !/(?:reduceMotion|reducedMotion|prefers-reduced-motion|animationScale)/i.test(source))
      add('DESIGN-MOTION-REDUCED', snapshot, source.search(/(?:animateTo\s*\(|\.animation\s*\(|\.transition\s*\(|geometryTransition\s*\()/), source.length,
        '存在自定义动效但未发现减弱动效线索', '提供 reduced-motion 或系统动效开关降级，保持动效可中断。', 0.5);
    if (/(?:Text|Button|Span|Hyperlink)\(\s*['"]|(?:placeholder|accessibilityText)\s*:\s*['"]/.test(source))
      applicable('DESIGN-HARDCODED-STRING', snapshot.file);
    for (const match of source.matchAll(/(?:Text|Button|Span|Hyperlink)\(\s*(['"])([^'"]{1,200})\1/g)) {
      const line = source.slice(0, match.index).split('\n').at(-1) ?? '';
      if (line.trimStart().startsWith('//') || !match[2].trim() || match[2].includes('$r(')) continue;
      add('DESIGN-HARDCODED-STRING', snapshot, match.index!, match.index! + match[0].length,
        `界面文案「${match[2].slice(0, 32)}」直接硬编码`, '改用 app.string.* 资源；变化内容使用占位符，并检查目标语言长度。', 0.65);
    }
    for (const match of source.matchAll(/\b(?:placeholder|accessibilityText)\s*:\s*(['"])([^'"]{1,200})\1/g)) {
      const line = source.slice(0, match.index).split('\n').at(-1) ?? '';
      if (line.trimStart().startsWith('//') || !match[2].trim() || match[2].includes('$r(')) continue;
      add('DESIGN-HARDCODED-STRING', snapshot, match.index!, match.index! + match[0].length,
        `界面语义文案「${match[2].slice(0, 32)}」直接硬编码`, '把可见文案和 accessibilityText 统一迁入 app.string.* 资源。', 0.55);
    }
    if (/(?:expandSafeArea|ignoreLayoutSafeArea)\s*\(/.test(source)) applicable('DESIGN-SAFE-AREA', snapshot.file);
    if (/(?:expandSafeArea|ignoreLayoutSafeArea)\s*\(/.test(source) && !/\b(?:safeAreaPadding|safeArea)\s*\(/i.test(source))
      add('DESIGN-SAFE-AREA', snapshot, source.search(/(?:expandSafeArea|ignoreLayoutSafeArea)\s*\(/), source.length,
        '页面使用了安全区延伸，但未发现内容避让线索', '背景可延伸，标题、输入和底部操作仍要按当前窗口安全区避让。', 0.55);
    if (/(?:AlertDialog|ActionSheet|DatePickerDialog|TimePickerDialog|TextPickerDialog)\.show\s*\(/.test(source))
      applicable('DESIGN-DIALOG-CONTEXT', snapshot.file);
    for (const match of source.matchAll(/(?:AlertDialog|ActionSheet|DatePickerDialog|TimePickerDialog|TextPickerDialog)\.show\s*\(/g))
      add('DESIGN-DIALOG-CONTEXT', snapshot, match.index!, match.index! + match[0].length,
        '弹窗使用全局 show 接口，未显式绑定 UIContext', '迁移到 UIContext.show* 或页面级弹窗，并验证返回、焦点和键盘避让。', 0.75);
    if (/\bList\s*\(/.test(source)) applicable('DESIGN-LIST-VIRTUALIZATION', snapshot.file);
    if (/\bList\s*\(/.test(source) && /\bForEach\s*\(/.test(source) && !/LazyForEach|Repeat\s*\(|virtualScroll/.test(source))
      add('DESIGN-LIST-VIRTUALIZATION', snapshot, source.search(/\bForEach\s*\(/), source.length,
        'List 内使用 ForEach，未发现虚拟化线索', '大数据量列表优先使用 Repeat/LazyForEach，并设置稳定 key。', 0.45);
    if (/(?:Text|Span)\(/.test(source)) applicable('DESIGN-TEXT-OVERFLOW', snapshot.file);
    for (const match of source.matchAll(/(?:Text|Span)\(\s*(['"])([^'"]{24,})\1/g))
      if (!/maxLines|textOverflow/.test(source.slice(match.index!, Math.min(source.length, match.index! + 360))))
        add('DESIGN-TEXT-OVERFLOW', snapshot, match.index!, match.index! + match[0].length,
          '较长文本未声明 maxLines 或 textOverflow', '为列表标题/描述设置行数与省略策略，并用最长语言和大字体验证。', 0.4);
    const ast = parser.parse(snapshot.file, source);
    if (!ast.parseDiagnostics.length) componentRanges.set(snapshot.file, ast.statements
      .filter((node: AstNode) => node.kind === parser.SyntaxKind.StructDeclaration)
      .map((node: AstNode) => ({ name: astText(node.name, ast), start: node.getStart(ast), end: node.getEnd() })));
    const accessibleRanges: { start: number; end: number }[] = [];
    if (!ast.parseDiagnostics.length) walk(parser, ast, node => {
      const name = componentName(parser, node, ast);
      if (!name) return;
      const attributes = attributeMap(parser, node, ast);
      if (attributes.has('accessibilityText') || attributes.has('accessibilityGroup'))
        accessibleRanges.push({ start: node.getStart(ast), end: node.getEnd(ast) });
    });
    const coveredByAccessibleAncestor = (node: AstNode) => accessibleRanges.some(range =>
      range.start < node.getStart(ast) && range.end >= node.getEnd(ast));
    if (!ast.parseDiagnostics.length) walk(parser, ast, node => {
      const name = componentName(parser, node, ast);
      if (!name) return;
      const attrs = attributeMap(parser, node, ast);
      if (attrs.has('border') || attrs.has('borderWidth') || attrs.has('shadow'))
        applicable('DESIGN-ELEVATION-DOUBLE', snapshot.file);
      if ((attrs.has('border') || attrs.has('borderWidth')) && attrs.has('shadow')) {
        const anchor = attrs.get('shadow') ?? attrs.get('border') ?? attrs.get('borderWidth')!;
        add('DESIGN-ELEVATION-DOUBLE', snapshot, anchor.getStart(ast), anchor.getEnd(),
          `${name} 同时声明边框与阴影，层级信号重复`, '高层表面二选一：border 0 + elevation，或细边框 + 无阴影。', 0.55);
      }
      const material = attrs.has('uiMaterial') ? 'uiMaterial' : attrs.has('hdsMaterial') ? 'hdsMaterial' : undefined;
      const systemProps = [...SYSTEM_MATERIAL_PROPS].filter(key => attrs.has(key));
      if (systemProps.length) {
        applicable('DESIGN-SYSTEM-MATERIAL-SCOPE', snapshot.file);
        const anchor = attrs.get(systemProps[0])!;
        if (profile.targetApi !== undefined && profile.targetApi < 26)
          add('DESIGN-SYSTEM-MATERIAL-SCOPE', snapshot, anchor.getStart(ast), anchor.getEnd(),
            `目标 SDK API ${profile.targetApi} 低于系统材质要求的 API 26`, '提升 targetSDKVersion 到 26，或改用不依赖系统材质的表达并保留普通背景。', 0.9);
        else if (systemProps.some(property => property !== 'systemMaterial') && !SYSTEM_MATERIAL_ADVANCED.has(name))
          add('DESIGN-SYSTEM-MATERIAL-SCOPE', snapshot, anchor.getStart(ast), anchor.getEnd(),
            `${name} 使用 ${systemProps.find(property => property !== 'systemMaterial')}，该属性未在组件声明中提供`,
            '只在 Chip/ChipGroup、SegmentButton、SelectionMenu 等声明该属性的组件上使用，并核对 SDK 组件范围。', 0.75);
        if (/\bImmersiveMaterial\b|\.systemMaterial\s*\(/.test(source) &&
          !/(?:isImmersiveMaterialSupported|getGlobalMaterialLevel|materialSupported|supportsMaterial)/i.test(source)) {
          applicable('DESIGN-SYSTEM-MATERIAL-CAPABILITY', snapshot.file);
          add('DESIGN-SYSTEM-MATERIAL-CAPABILITY', snapshot, anchor.getStart(ast), anchor.getEnd(),
            '使用 ImmersiveMaterial/systemMaterial 但未发现设备能力探测', '先查询 uiMaterial.isImmersiveMaterialSupported() 或 getGlobalMaterialLevel()，不支持时回退稳定语义背景。', 0.55);
        }
      }
      if (attrs.has('materialLevel')) {
        applicable('DESIGN-MATERIAL-LEVEL', snapshot.file);
        const anchor = attrs.get('materialLevel')!;
        const level = /MaterialLevel\.([A-Z_]+)/.exec(astText(anchor.arguments?.[0], ast))?.[1] ??
          astText(anchor.arguments?.[0], ast);
        if (!name.startsWith('Hds'))
          add('DESIGN-MATERIAL-LEVEL', snapshot, anchor.getStart(ast), anchor.getEnd(),
            `${name} 使用 materialLevel，但该参数只属于 HDS SystemMaterialParams`, '只在 Hds 组件的 systemMaterialEffect 中设置 materialLevel。', 0.85);
        else if (level && !GRADED_MATERIAL_LEVELS.has(level))
          add('DESIGN-MATERIAL-LEVEL', snapshot, anchor.getStart(ast), anchor.getEnd(),
            `${name} 的 materialLevel 取值「${level.slice(0, 32)}」不在 EXQUISITE/GENTLE/SMOOTH 内`, '使用 hdsMaterial.MaterialLevel 的注册枚举值。', 0.75);
      }
      if (attrs.has('systemMaterialEffect') && !HDS_MATERIAL_HOSTS.has(name)) {
        applicable('DESIGN-HDS-MATERIAL-EFFECT', snapshot.file);
        const anchor = attrs.get('systemMaterialEffect')!;
        add('DESIGN-HDS-MATERIAL-EFFECT', snapshot, anchor.getStart(ast), anchor.getEnd(),
          `${name} 使用 systemMaterialEffect，但该配置只声明在 HdsNavigation/HdsTabs`, 'HDS 场景使用 HdsNavigation/HdsTabs；普通 ArkUI 组件改用 systemMaterial。', 0.8);
      }
      if (material) {
        applicable(material === 'uiMaterial' ? 'DESIGN-MATERIAL-SCOPE' : 'DESIGN-MATERIAL-HDS-PATH', snapshot.file);
        applicable('DESIGN-MATERIAL-NESTED-EFFECT', snapshot.file);
        const at = attrs.get(material)!.getStart(ast);
        if (material === 'hdsMaterial' && !name.startsWith('Hds'))
          add('DESIGN-MATERIAL-HDS-PATH', snapshot, at, attrs.get(material)!.getEnd(),
            `${name} 使用 hdsMaterial，但 HDS 材质只适用于 Hds 组件`, 'HDS 材质只用于 Hds 组件；ArkUI 场景改用 uiMaterial 并单独核对能力与区域。', 0.7);
        if (material === 'uiMaterial' && !MATERIAL_ARKUI_COMPONENTS.has(name))
          add('DESIGN-MATERIAL-SCOPE', snapshot, at, attrs.get(material)!.getEnd(),
            `${name} 不在沉浸材质支持组件范围内`, '只在 Slider、Toggle、Select、Navigation 等支持组件上使用 uiMaterial，并提供普通背景降级。', 0.6);
        if (['blur', 'backdropBlur', 'shadow'].some(key => attrs.has(key)))
          add('DESIGN-MATERIAL-NESTED-EFFECT', snapshot, at, attrs.get(material)!.getEnd(),
            `${name} 同时使用材质与模糊/阴影`, '材质已包含模糊；同节点关闭自带阴影，避免再叠加 blur 或 shadow。', 0.55);
        const opacity = literalNumber(attrs.get('opacity')?.arguments?.[0], parser, ast);
        if (opacity !== undefined && opacity < 0.6) {
          applicable('DESIGN-MATERIAL-WEAK-READABLE', snapshot.file);
          add('DESIGN-MATERIAL-WEAK-READABLE', snapshot, at, attrs.get(material)!.getEnd(),
            `${name} 材质节点透明度 ${opacity}，弱效果下可读性可能不足`, '保证弱效果下仍有稳定对比；不要用不可辨识的透明层作为降级方案。', 0.5);
        }
      }
      if (name === 'Tabs' || name === 'HdsTabs') {
        let tabCount = 0;
        walk(parser, node, child => { if (componentName(parser, child, ast) === 'TabContent') tabCount += 1; });
        const limit = name === 'HdsTabs' ? 4 : 5;
        if (tabCount > limit) {
          applicable('DESIGN-TABS-DENSITY', snapshot.file);
          add('DESIGN-TABS-DENSITY', snapshot, node.getStart(ast), node.getEnd(),
            `${name} 含 ${tabCount} 个页签，超过${name === 'HdsTabs' ? '项目默认 4' : '官方常见 5'} 项`,
            '收敛主业务分类；更多入口改用二级导航或宽窗侧栏。', 0.6);
        }
      }
      const stateColor = attrs.get('fontColor') ?? attrs.get('backgroundColor');
      const stateColorValue = stateColor ? (stateColor.arguments ?? []).map((arg: AstNode) => astText(arg, ast)).join(',') : '';
      if (stateColor && /\?/.test(stateColorValue) &&
        !['accessibilityText', 'accessibilityDescription', 'accessibilityChecked', 'accessibilitySelected'].some(key => attrs.has(key))) {
        applicable('DESIGN-COLOR-ONLY-STATE', snapshot.file);
        add('DESIGN-COLOR-ONLY-STATE', snapshot, stateColor.getStart(ast), stateColor.getEnd(ast),
          `${name} 用三元颜色表达状态，未发现文本、图标或无障碍状态线索`,
          '补充非颜色线索与 accessibilityChecked/Selected/Description，避免仅靠颜色区分。', 0.45);
      }
      const a11yText = attrs.get('accessibilityText')?.arguments?.[0];
      const visibleArg = node.arguments?.[0];
      const visibleText = (visibleArg ? astText(visibleArg, ast).trim() : '').replace(/^(['"`])([\s\S]*)\1$/, '$2');
      if (['Button', 'Text', 'Span', 'Hyperlink'].includes(name) && a11yText && visibleText &&
        astText(a11yText, ast).trim().replace(/^(['"`])([\s\S]*)\1$/, '$2') === visibleText) {
        applicable('DESIGN-A11Y-REDUNDANT-NAME', snapshot.file);
        add('DESIGN-A11Y-REDUNDANT-NAME', snapshot, a11yText.getStart(ast), a11yText.getEnd(),
          `${name} 重复设置与可见文本相同的 accessibilityText`, '删除重复名称，保留可见文本；仅补充操作结果或状态说明。', 0.6);
      }
      if (!SOURCE_COMPONENTS.has(name)) return;
      const interactive = attrs.has('onClick') || ['Checkbox', 'Toggle', 'Radio', 'TextInput', 'TextArea', 'Search'].includes(name);
      if (!interactive && name !== 'Image') return;
      if (interactive) applicable('DESIGN-A11Y-NAME', snapshot.file);
      if (interactive && CUSTOM_INTERACTIVE.has(name)) applicable('DESIGN-A11Y-ROLE', snapshot.file);
      if (name === 'Image') applicable('DESIGN-IMAGE-A11Y', snapshot.file);
      if (['TextInput', 'TextArea', 'Search'].includes(name)) applicable('DESIGN-INPUT-LABEL', snapshot.file);
      if (attrs.has('focusable')) applicable('DESIGN-FOCUS-VISIBLE', snapshot.file);
      if (interactive && (attrs.has('width') || attrs.has('height'))) applicable('DESIGN-TOUCH-TARGET', snapshot.file);
      const arg = node.arguments?.[0];
      const argText = arg ? astText(arg, ast).trim() : '';
      // 构造参数里的 placeholder 与动态可见文本同样是可读名称；不能只认字符串字面量。
      const constructorPlaceholder = arg?.kind === parser.SyntaxKind.ObjectLiteralExpression && /\bplaceholder\b/.test(argText);
      const accessibilityGroup = attrs.get('accessibilityGroup')?.arguments?.[0];
      const groupedName = attrs.has('accessibilityGroup') && astText(accessibilityGroup, ast).trim() !== 'false';
      let childLabel = false;
      if (CUSTOM_INTERACTIVE.has(name) || name === 'Button') walk(parser, node, child => {
        const childName = componentName(parser, child, ast);
        if (!childName || !['Text', 'Button', 'Image', 'SymbolGlyph'].includes(childName)) return;
        const childAttributes = attributeMap(parser, child, ast);
        const childArgument = child.arguments?.[0];
        if (childAttributes.has('accessibilityText') || (childArgument && astText(childArgument, ast).trim())) childLabel = true;
      });
      const hasName = attrs.has('accessibilityText') || constructorPlaceholder || childLabel || groupedName || coveredByAccessibleAncestor(node) ||
        (['TextInput', 'TextArea', 'Search'].includes(name) && attrs.has('placeholder')) ||
        (['Button', 'Text'].includes(name) && argText.length > 0 && argText !== '{}');
      if (interactive && !hasName) add('DESIGN-A11Y-NAME', snapshot, node.getStart(ast), node.getEnd(),
        `${name} 可交互节点未见明确无障碍名称`, '补充有业务意义的 accessibilityText，或核对父级组合语义与子文本。', 0.7);
      if (interactive && CUSTOM_INTERACTIVE.has(name) && !attrs.has('accessibilityRole'))
        add('DESIGN-A11Y-ROLE', snapshot, node.getStart(ast), node.getEnd(),
          `${name} 自绘交互节点未声明 accessibilityRole`, '按交互语义声明 BUTTON 等角色，必要时使用 accessibilityGroup 组合子内容。', 0.65);
      if (name === 'Image' && !attrs.has('accessibilityText') && !attrs.has('accessibilityLevel'))
        add('DESIGN-IMAGE-A11Y', snapshot, node.getStart(ast), node.getEnd(),
          'Image 未声明替代语义或装饰隐藏', '信息图片补充 accessibilityText；装饰图片显式使用 accessibilityLevel(NO)。', 0.55);
      if (['TextInput', 'TextArea', 'Search'].includes(name) && !attrs.has('placeholder') && !attrs.has('accessibilityText') &&
        !constructorPlaceholder)
        add('DESIGN-INPUT-LABEL', snapshot, node.getStart(ast), node.getEnd(),
          `${name} 未发现标签、占位说明或无障碍名称`, '补充可见标签或 placeholder，并同步 accessibilityText 和错误状态。', 0.65);
      const focusable = attrs.get('focusable')?.arguments?.[0];
      if (interactive && focusable && astText(focusable, ast).trim() === 'false')
        add('DESIGN-FOCUS-VISIBLE', snapshot, attrs.get('focusable')!.getStart(ast), attrs.get('focusable')!.getEnd(),
          `${name} 可交互但禁止获得焦点`, '保留交互目标可聚焦，并为键盘、遥控器和辅助技术提供焦点反馈。', 0.8);
      const undersized = interactive ? ['width', 'height'].flatMap(key => {
        const value = literalNumber(attrs.get(key)?.arguments?.[0], parser, ast);
        return value !== undefined && value < DESIGN_STYLE_BASELINE.minimumTouchTargetVp ? [key + '=' + value + 'vp'] : [];
      }) : [];
      if (undersized.length) add('DESIGN-TOUCH-TARGET', snapshot, node.getStart(ast), node.getEnd(),
        `${name} 显式尺寸 ${undersized.join('、')} 小于 ${DESIGN_STYLE_BASELINE.minimumTouchTargetVp}vp 内部审查底线`,
        '优先扩大到 48vp 推荐热区，至少保证 40vp；实际命中区仍以设备为准。', 0.65);
    });
  }
  for (const page of pages) {
    const snapshot = files.find(file => file.file === page.file);
    if (!snapshot) continue;
    applicable('DESIGN-STATE-COVERAGE', page.file);
    if (page.container === 'destination') applicable('DESIGN-NAVIGATION-BACK', page.file);
    if (devices.some(device => ['tablet', 'pc', 'foldable'].includes(device)) &&
      page.components.some(name => ['Tabs', 'Navigation'].includes(name))) applicable('DESIGN-HDS-ADAPTIVE', page.file);
    const pageStates = snapshot ? detectPageStates(snapshot.text) : [];
    if (snapshot && pageStates.length === 2 && pageStates[1] === '待确认')
      add('DESIGN-STATE-COVERAGE', snapshot, 0, Math.min(snapshot.text.length, 1),
        `${page.title} 页面未出现加载、空态、错误或权限状态线索`, '按主任务核对正常、加载、空态、错误、取消、权限拒绝和能力不支持状态。', 0.45);
    if (page.container === 'destination' && page.source !== 'destination' && !/Navigation|NavDestination|onBackPress|router\.back|\.pop\s*\(/.test(snapshot.text))
      add('DESIGN-NAVIGATION-BACK', snapshot, 0, Math.min(snapshot.text.length, 1),
        `${page.title} 非入口页未发现系统返回或导航线索`, '保留 Navigation/NavDestination 的系统返回，或提供返回、关闭、取消入口。', 0.35);
    if (snapshot && devices.some(device => ['tablet', 'pc', 'foldable'].includes(device)) &&
      page.components.some(name => ['Tabs', 'Navigation'].includes(name)) && page.hdsComponents.length === 0)
      add('DESIGN-HDS-ADAPTIVE', snapshot, 0, Math.min(snapshot.text.length, 1),
        `${page.title} 在多端目标下使用通用导航/页签且未发现 HDS 自适应组件`,
        '复核 HdsNavigation/HdsTabs/HdsSideBar 的适用性；该项只提示复核，不强制替换。', 0.4);
  }
  const colorFiles = files.filter(file => /\/src\/main\/resources\/base\/element\/color\.json$/.test(file.file));
  for (const snapshot of colorFiles) {
    for (const ruleId of ['DESIGN-TOKEN-NAMING', 'DESIGN-DARK-COLOR-MISSING', 'DESIGN-CONTRAST']) mark(ruleId, snapshot.file);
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
        if (name && APPEARANCE_TOKEN.test(name))
          add('DESIGN-TOKEN-NAMING', snapshot, 0, snapshot.text.length,
            `颜色 Token「${name}」使用外观命名`, '改为业务语义名称，并在 base/dark 中维护同名映射。', 0.65);
        if (name && /^#[0-9a-fA-F]{6,8}$/.test(color) && !darkNames.has(name))
          add('DESIGN-DARK-COLOR-MISSING', snapshot, 0, snapshot.text.length,
            `固定颜色 ${name} 没有同名 dark 覆盖`, '确认颜色是否应随主题变化；需要变化时补充 dark/element/color.json 并实测对比度。', 0.65);
      }
    } catch { /* ignored for the same reason as above. */ }
  }
  const textColors = tokens.colors.filter(color => /(?:text|font).*(?:primary|secondary)|(?:primary|secondary).*(?:text|font)|ink/i.test(color.name));
  const backgroundColors = tokens.colors.filter(color => /background|surface|canvas|page_bg/i.test(color.name));
  for (const foreground of textColors.slice(0, 8)) for (const background of backgroundColors.slice(0, 8)) {
    const snapshot = files.find(file => file.file === foreground.file);
    if (!snapshot) continue;
    // WCAG does not require 4.5:1 for disabled/inactive surfaces; pairing a normal
    // text token with a disabled background is not a readable-content failure.
    if (/disabled|inactive|(?:^|_)off(?:_|$)/i.test(`${foreground.name} ${background.name}`)) continue;
    // Button/on-primary text is designed for its own fill, not a page background.
    if (/(?:button.*text|text.*button|on[_-]?(?:primary|accent))/i.test(foreground.name) &&
      !/(?:button|primary|accent)/i.test(background.name)) continue;
    const ratio = contrastRatio(foreground.value, background.value);
    if (ratio !== undefined && ratio < 4.5)
      add('DESIGN-CONTRAST', snapshot, 0, snapshot.text.length,
        `颜色 ${foreground.name} 与 ${background.name} 的静态对比度为 ${ratio.toFixed(2)}:1，低于正文 4.5:1`,
        '调整前景或背景 Token；标题/大图标至少 3:1，正文至少 4.5:1，并在透明材质和深色模式复测。', 0.9);
    if (foreground.dark && background.dark) {
      const darkRatio = contrastRatio(foreground.dark, background.dark);
      if (darkRatio !== undefined && darkRatio < 4.5)
        add('DESIGN-CONTRAST', snapshot, 0, snapshot.text.length,
          `深色 ${foreground.name} 与 ${background.name} 的静态对比度为 ${darkRatio.toFixed(2)}:1，低于正文 4.5:1`,
          '调整 dark 资源并验证深色页面最终像素对比度；不要只依赖静态色板。', 0.9);
    }
  }
  const baseStrings = files.filter(file => /\/src\/main\/resources\/base\/element\/string\.json$/.test(file.file));
  for (const snapshot of baseStrings) {
    for (const ruleId of ['DESIGN-MISSING-LOCALE', 'DESIGN-LOCALE-PLACEHOLDER']) mark(ruleId, snapshot.file);
    const moduleRoot = snapshot.file.replace('/src/main/resources/base/element/string.json', '');
    const locales = new Set(files.flatMap(file => {
      const match = new RegExp(`^${moduleRoot.replace(/[.*+?^${}()|[\\]\\]/g, '\\$&')}\\/src\\/main\\/resources\\/([^/]+)\\/element\\/string\\.json$`).exec(file.file);
      return match && match[1] !== 'base' && match[1] !== 'dark' ? [match[1]] : [];
    }));
    for (const locale of locales) {
      const localized = files.find(file => file.file === `${moduleRoot}/src/main/resources/${locale}/element/string.json`);
      const names = new Set<string>();
      const baseValues = new Map<string, string>();
      const localizedValues = new Map<string, string>();
      try {
        const value = record(JSON.parse(snapshot.text));
        if (Array.isArray(value?.string)) for (const raw of value.string) {
          const entry = record(raw), name = text(entry?.name);
          if (name) baseValues.set(name, text(entry?.value));
        }
      } catch { /* ignored. */ }
      if (localized) try {
        const value = record(JSON.parse(localized.text));
        if (Array.isArray(value?.string)) for (const raw of value.string) {
          const entry = record(raw), name = text(entry?.name);
          if (name) { names.add(name); localizedValues.set(name, text(entry?.value)); }
        }
      } catch { /* ignored. */ }
      try {
        const value = record(JSON.parse(snapshot.text));
        if (Array.isArray(value?.string)) for (const raw of value.string) {
          const name = text(record(raw)?.name);
          if (name && !names.has(name)) add('DESIGN-MISSING-LOCALE', snapshot, 0, snapshot.text.length,
            `${locale} 缺少字符串 ${name}`, '补充目标语言资源并核对占位符类型、顺序和长文本布局。', 0.7);
          if (name && names.has(name) && baseValues.has(name)) {
            const expected = placeholders(baseValues.get(name) ?? '');
            const actual = placeholders(localizedValues.get(name) ?? '');
            if (expected.join('|') !== actual.join('|'))
              add('DESIGN-LOCALE-PLACEHOLDER', snapshot, 0, snapshot.text.length,
                `${locale} 字符串 ${name} 的占位符不一致：${expected.join('、') || '无'} → ${actual.join('、') || '无'}`,
                '统一占位符类型与顺序；复杂句子使用具名或位置参数并补充翻译语境。', 0.8);
          }
        }
      } catch { /* ignored. */ }
    }
  }
  let baselineSummary: BaselineSummary | undefined;
  if (options.baseline) {
    const applied = applyBaseline(run, options.baseline);
    run.findings = applied.run.findings;
    baselineSummary = applied.summary;
  }
  const severityRank = { high: 0, medium: 1, low: 2 } as const;
  const fileTexts = new Map(files.map(file => [file.file, file.text]));
  const grouped = new Map<string, DesignIssueGroup>();
  const actions = new Map<string, { id: string; findingIds: string[] }>();
  for (const finding of run.findings) {
    const rule = designRule(finding.ruleId);
    const existing: DesignIssueGroup = grouped.get(rule.id) ?? {
      id: stableHash(['design-issue', rule.id]).slice(0, 16), ruleId: rule.id, title: rule.title,
      dimension: rule.dimension, severity: rule.severity, confidence: finding.confidence, count: 0,
      files: [], pages: [], message: rule.description, impact: rule.impact, suggestion: rule.suggestion,
      verification: rule.verification, source: rule.source, sourceLevel: rule.sourceLevel, h7Rules: rule.h7Rules,
      occurrences: [], actions: []
    };
    const owner = componentRanges.get(finding.file)?.find(span => span.start <= finding.range.start && span.end >= finding.range.end);
    // 同一组件中同一条规则、相同问题与改法可合并处理；不能定位到组件时保留独立行动。
    const id = owner ? stableHash([rule.id, finding.file, owner.name, finding.message, finding.suggestion]).slice(0, 24) : finding.id;
    let action = actions.get(id);
    if (!action) {
      action = { id, findingIds: [] };
      actions.set(id, action);
      existing.actions!.push(action);
    }
    action.findingIds.push(finding.id);
    existing.count += 1;
    existing.confidence = Math.max(existing.confidence, finding.confidence);
    if (severityRank[finding.severity] < severityRank[existing.severity]) existing.severity = finding.severity;
    if (!existing.files.includes(finding.file)) existing.files.push(finding.file);
    for (const page of pageForFile(finding.file, pages)) if (!existing.pages.includes(page)) existing.pages.push(page);
    if (existing.occurrences.length < 24) existing.occurrences.push({
      file: finding.file, line: lineOf(fileTexts.get(finding.file) ?? '', finding.range.start),
      message: finding.message, evidence: finding.evidence.slice(0, 2)
    });
    grouped.set(rule.id, existing);
  }
  const groups = [...grouped.values()].sort((a, b) => severityRank[a.severity] - severityRank[b.severity] ||
    b.count - a.count || a.ruleId.localeCompare(b.ruleId));
  const coverage: DesignCoverageItem[] = DESIGN_RULES.map(rule => {
    const filesForRule = evaluatedRules.get(rule.id) ?? new Set<string>();
    const findingCount = run.findings.filter(finding => finding.ruleId === rule.id).length;
    const groupCount = groups.filter(group => group.ruleId === rule.id).length;
    const status: DesignCoverageItem['status'] = rule.detector === 'runtime' ? 'unverified' :
      filesForRule.size === 0 ? 'not-applicable' : rule.detector === 'heuristic' ? 'partial' : 'checked';
    const missing = status === 'unverified' ? [rule.verification] : status === 'not-applicable' ? ['当前产品未发现适用结构'] : [];
    return { id: rule.id, title: rule.title, dimension: rule.dimension, status, detector: rule.detector,
      checkedFiles: filesForRule.size, scannedFiles: checked.size, findingCount, groupCount, sourceLevel: rule.sourceLevel,
      h7Rules: rule.h7Rules, missing };
  });
  for (const value of dimensions.values()) {
    const applicable = coverage.filter(item => item.dimension === value.id);
    value.status = applicable.some(item => item.status === 'checked') ? 'checked' :
      applicable.some(item => item.status === 'partial') ? 'partial' : 'missing';
    value.groupCount = groups.filter(group => group.dimension === value.id).length;
    value.missing = applicable.filter(item => item.status === 'unverified').map(item => item.title).slice(0, 8);
  }
  const sourceHash = options.sourceHash;
  const contractHash = options.contract ? stableHash(options.contract) : undefined;
  const findEvidence = matchDeviceEvidence(files.length ? options.evidence?.entries ?? [] : [], devices, sourceHash, contractHash);
  for (const group of groups) {
    const rule = designRule(group.ruleId);
    const containers = [...new Set(pages.filter(page => group.files.includes(page.file)).map(page => page.container ?? 'undeclared'))];
    const observed = findEvidence(group.ruleId).evidence?.conclusion ?? 'unverified';
    group.actionCount = group.actions!.length;
    group.basis = { level: group.sourceLevel, detector: rule.detector, reference: designRuleReference(rule),
      devices, containers, observed, locations: group.count };
    const level = { 'official-required': '官方要求', 'official-recommended': '官方建议', 'project-default': '项目策略', mixed: '混合依据' }[group.sourceLevel];
    group.basisText = `${level} · ${rule.detector} · 目标设备 ${devices.join('/')} · 容器 ${containers.join('/') || '未确定'} · 实测 ${observed} · ${group.basis.reference}`;
  }
  const recommendations: DesignRecommendation[] = groups.slice(0, 16).map(group => ({
    id: stableHash(['design-recommendation', group.ruleId]).slice(0, 16),
    basis: group.basis,
    priority: group.severity === 'high' ? 'P0' : group.severity === 'medium' ? 'P1' : 'P2',
    title: `${group.title} · ${group.count} 处 · ${group.actionCount} 项整改行动`, detail: `${group.suggestion} 依据：${group.basisText}。影响：${group.impact}`,
    ruleIds: [group.ruleId], h7Rules: group.h7Rules, affectedPages: group.pages, verification: group.verification
  }));
  const summary = {
    rawFindingCount: run.findings.length, actionCount: actions.size,
    high: run.findings.filter(finding => finding.severity === 'high').length,
    medium: run.findings.filter(finding => finding.severity === 'medium').length,
    low: run.findings.filter(finding => finding.severity === 'low').length,
    groups: groups.length,
    checkedRules: coverage.filter(item => item.status === 'checked').length,
    partialRules: coverage.filter(item => item.status === 'partial').length,
    unverifiedRules: coverage.filter(item => item.status === 'unverified').length,
    checkedFiles: checked.size,
    verifiedChecks: 0,
    failedChecks: 0
  };
  for (const item of coverage) {
    const hit = findEvidence(item.id).evidence;
    if (hit) item.evidence = { level: hit.level, conclusion: hit.conclusion };
  }
  // 整页关系覆盖：每类关系逐页给出 checked/partial/not-checked，未检查页不进入“通过”。
  const relationshipRules: { id: DesignRelationshipCoverageItem['relationship']; title: string; rules: string[] }[] = [
    { id: 'alignment', title: '对齐', rules: ['DESIGN-ACTION-COLUMN', 'DESIGN-ICON-OPTICAL'] },
    { id: 'grouping', title: '空间分组', rules: ['DESIGN-SPACING-RELATION', 'DESIGN-SPACING-GRID'] },
    { id: 'density', title: '整屏密度', rules: ['DESIGN-FIXED-DIMENSION', 'DESIGN-TYPE-SCALE', 'DESIGN-TEXT-OVERFLOW'] },
    { id: 'hierarchy', title: '信息层级', rules: ['DESIGN-ELEVATION-DOUBLE', 'DESIGN-HAIRLINE', 'DESIGN-CONTRAST'] },
    { id: 'state', title: '控件状态',
      rules: DESIGN_RULES.filter(rule => rule.dimension === 'state' || rule.dimension === 'states').map(rule => rule.id) },
    { id: 'geometry', title: '控件几何与圆角', rules: ['DESIGN-RADIUS-SCALE', 'DESIGN-RADIUS-NESTED', 'DESIGN-TOUCH-TARGET'] }
  ];
  const relationshipCoverage: DesignRelationshipCoverageItem[] = [];
  for (const page of pages) for (const relationship of relationshipRules) {
    const rulesForRelationship = relationship.rules
      .map(id => DESIGN_RULES.find(rule => rule.id === id))
      .filter((rule): rule is (typeof DESIGN_RULES)[number] => Boolean(rule));
    if (!rulesForRelationship.length) continue;
    const applicable = rulesForRelationship.some(rule => evaluatedRules.get(rule.id)?.has(page.file));
    const findingCount = run.findings.filter(finding => finding.file === page.file && relationship.rules.includes(finding.ruleId)).length;
    const heuristic = rulesForRelationship.some(rule => rule.detector === 'heuristic');
    const device = rulesForRelationship.some(rule => {
      const level = coverage.find(item => item.id === rule.id)?.evidence?.level;
      return level === 'device' || level === 'cross-device';
    });
    relationshipCoverage.push({ relationship: relationship.id, title: relationship.title, page: page.route || page.file,
      status: !applicable ? 'not-checked' : heuristic ? 'partial' : 'checked', evidence: device ? 'device' : 'static',
      findingCount });
  }
  // 8 档断点矩阵：5 个宽度档 + 3 个高度档。静态线索只证明存在断点/响应式入口，
  // 逐档布局、溢出与交互仍需多设备预览或真机验证。
  const breakpointCoverage: DesignBreakpointCoverageItem[] = [];
  for (const page of pages) {
    const text = sourceText(files, page.file);
    const widthSignal = /\bWidthBreakpoint\b|getWindowWidthBreakpoint|ContainerReader/.test(text);
    const heightSignal = /\bHeightBreakpoint\b|getWindowHeightBreakpoint|ContainerReader/.test(text);
    const generic = /\bGridRow\b|\bGridCol\b|mediaquery|matchMediaSync|breakpoint/i.test(text);
    const snapshot = files.find(file => file.file === page.file);
    for (const state of HARMONY_DESIGN_SYSTEM.breakpointMatrix.states) {
      const width = state.id.startsWith('WIDTH_');
      const status: DesignBreakpointCoverageItem['status'] = (width ? widthSignal : heightSignal) ? 'covered' :
        generic ? 'partial' : 'unchecked';
      breakpointCoverage.push({ id: state.id, label: state.label, usage: state.usage, status,
        page: page.route || page.file,
        evidence: snapshot && status !== 'unchecked' ? [`source:${snapshot.file}:${snapshot.contentHash.slice(0, 12)}`] : [] });
    }
  }
  const verification = DESIGN_VERIFICATION_MATRIX.map(item => {
    const matched = findEvidence(item.id);
    return { ...item, ...(item.id === 'VERIFY-RTL' && rtlCandidates ? {
      reason: `未发现 RTL 语言资源声明；${rtlCandidates} 处固定方向只列为核对项。 ${item.reason}`
    } : {}), status: (matched.evidence?.conclusion ?? 'unverified') as DesignEvidenceConclusion, ...matched };
  });
  summary.verifiedChecks = verification.filter(item => item.status === 'passed').length;
  summary.failedChecks = verification.filter(item => item.status === 'failed').length;
  const contract = options.contract ? compareContract(options.contract, profile) : undefined;
  return { sourceHash, ...(contractHash ? { contractHash } : {}), rules: DESIGN_RULES.map(rule => rule.id),
    checkedFiles: checked.size, findings: run.findings,
    missing: run.missing, dimensions: [...dimensions.values()], groups, recommendations,
    coverage, relationshipCoverage, breakpointCoverage, verification, summary,
    ...(options.evidence ? { evidence: options.evidence } : {}),
    ...(contract ? { contract } : {}),
    ...(baselineSummary ? { baseline: baselineSummary } : {}) };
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

const REVIEW_READABILITY = `
  html:root{color-scheme:light dark;--review-info:#2457a6;--review-note:#755c20}
  body main{overflow-wrap:anywhere}
  main :is(.coverage,.pages,.verification,.swatches,.roles){min-width:0}
  main .coverage{grid-template-columns:repeat(auto-fill,minmax(min(100%,240px),1fr))}
  main .pages{grid-template-columns:repeat(auto-fill,minmax(min(100%,250px),1fr))}
  main .verification{grid-template-columns:repeat(auto-fill,minmax(min(100%,260px),1fr))}
  main .swatches{grid-template-columns:repeat(auto-fill,minmax(min(100%,180px),1fr))}
  main .roles{grid-template-columns:repeat(auto-fill,minmax(min(100%,155px),1fr))}
  main :is(.eyebrow,.occurrences code,.role span,.coverage-item:not(.unverified)>span,.verification em,.chips i.hds){color:var(--review-info)}
  main .boundary{color:var(--review-note)}
  main :is(.metric,.pill,.page-head h3,.page-head span,.issue dd){min-width:0}
  @media(max-width:480px){
    main .issue dl,main .coverage-item{grid-template-columns:minmax(0,1fr)}
    main :is(.page-head,.issue-head){flex-wrap:wrap}
    main .page-head span{max-width:none}
    main th,main td{padding-inline:.25rem}
  }
  @media(prefers-color-scheme:dark){html:root{--review-info:#a9c7ff;--review-note:#f2cb74}}
`;

function renderReviewHtml(profile: DesignProfile, audit: DesignAudit, theme: DesignThemeAnalysis): string {
  const accent = profile.visualSystem.accent;
  const swatches = profile.visualSystem.colors.slice(0, 80).map(color => `<div class="swatch"><span style="background:${escapeHtml(color.value)}"></span><div><b>${escapeHtml(color.name)}</b><small>${escapeHtml(color.value)}${color.dark ? ` · dark ${escapeHtml(color.dark)}` : ' · 深色待确认'}</small></div></div>`).join('');
  const roles = theme.semanticRoles.map(role => `<div class="role ${role.status}"><b>${escapeHtml(role.role)}</b><span>${escapeHtml(role.token ?? '未找到')}</span><small>${role.status === 'checked' ? '已覆盖深浅色' : role.status === 'partial' ? '深色待确认' : '未找到语义 Token'}</small></div>`).join('');
  const pages = profile.pages.map(page => `<article class="page"><div class="page-head"><h3>${escapeHtml(page.title)}</h3><span>${escapeHtml(page.route)}</span></div><p>${escapeHtml(page.module)}</p><div class="chips">${page.components.slice(0, 8).map(name => `<i>${escapeHtml(name)}</i>`).join('')}${page.hdsComponents.slice(0, 4).map(name => `<i class="hds">${escapeHtml(name)}</i>`).join('')}</div><small>${escapeHtml(page.states.join(' · '))}</small></article>`).join('');
  const findings = audit.findings.slice(0, 200).map(finding => `<tr><td><span class="severity ${finding.severity}">${finding.severity}</span></td><td><code>${escapeHtml(finding.ruleId)}</code><br>${escapeHtml(finding.message)}</td><td>${escapeHtml(finding.file)}</td><td>${escapeHtml(finding.suggestion)}</td></tr>`).join('');
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(profile.product)} · 设计审阅报告</title><style>${REVIEW_READABILITY}
  :root{--accent:${escapeHtml(accent)};--text:#172033;--muted:#667085;--line:#e2e7ef;--surface:#fff;--bg:#f4f6fa;--danger:#b42318;--warning:#9a5b00;--success:#26734d}*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font-family:"HarmonyOS Sans","HarmonyOS Sans SC",system-ui,sans-serif;line-height:1.55}main{max-width:1120px;margin:0 auto;padding:40px 24px 70px}.hero{padding:32px;background:var(--surface);border:1px solid var(--line);border-radius:16px;box-shadow:0 16px 40px rgba(25,40,70,.08)}.eyebrow{font-size:11px;letter-spacing:.12em;color:var(--accent);font-weight:750;text-transform:uppercase}.hero h1{font-size:32px;line-height:1.15;margin:8px 0}.hero p{color:var(--muted);margin:0}.metrics{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin:18px 0}.metric,.panel{background:var(--surface);border:1px solid var(--line);border-radius:14px}.metric{padding:16px}.metric b{font-size:24px;display:block}.metric span{font-size:11px;color:var(--muted)}.panel{padding:22px;margin-top:18px}.panel h2{font-size:17px;margin:0 0 14px}.swatches{display:grid;grid-template-columns:repeat(auto-fill,minmax(180px,1fr));gap:9px}.swatch{display:flex;gap:9px;align-items:center;padding:8px;border:1px solid var(--line);border-radius:10px}.swatch>span{width:38px;height:38px;border-radius:9px;flex:none;border:1px solid rgba(0,0,0,.08)}.swatch b{display:block;font-size:11px}.swatch small{display:block;font-size:10px;color:var(--muted)}.roles{display:grid;grid-template-columns:repeat(auto-fill,minmax(160px,1fr));gap:8px;margin-top:16px}.role{padding:11px;border:1px solid var(--line);border-radius:10px}.role b,.role span,.role small{display:block}.role b{font-size:11px}.role span{font-size:11px;color:var(--accent);overflow:hidden;text-overflow:ellipsis}.role small{font-size:10px;color:var(--muted)}.role.missing{border-color:#f0c8c5}.role.partial{border-color:#ecd3a4}.pages{display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:10px}.page{padding:14px;border:1px solid var(--line);border-radius:12px}.page-head{display:flex;justify-content:space-between;gap:8px}.page h3{font-size:14px;margin:0}.page-head span{font-size:10px;color:var(--muted);max-width:50%;overflow:hidden;text-overflow:ellipsis}.page p{font-size:10px;color:var(--muted);margin:4px 0 10px}.chips{display:flex;flex-wrap:wrap;gap:4px}.chips i{font-style:normal;font-size:9px;padding:3px 6px;border-radius:999px;background:#eef2f8;color:#45536a}.chips i.hds{background:color-mix(in srgb,var(--accent) 12%,#fff);color:var(--accent)}.page>small{display:block;margin-top:9px;font-size:10px;color:var(--muted)}table{width:100%;border-collapse:collapse;font-size:11px}th,td{padding:9px;border-bottom:1px solid var(--line);text-align:left;vertical-align:top}th{color:var(--muted);font-weight:650}code{font-family:ui-monospace,SFMono-Regular,monospace;color:var(--accent)}.severity{text-transform:uppercase;font-size:9px;font-weight:750}.severity.high{color:var(--danger)}.severity.medium{color:var(--warning)}.severity.low{color:var(--success)}.boundary{margin-top:18px;padding:14px;border:1px solid #ecd3a4;border-radius:10px;background:#fff9ed;color:#755c20;font-size:11px}@media(max-width:720px){main{padding:18px 12px 40px}.hero{padding:22px}.hero h1{font-size:26px}.metrics{grid-template-columns:repeat(2,1fr)}.panel{padding:16px}table{font-size:10px}th:nth-child(3),td:nth-child(3){display:none}}
@media (prefers-color-scheme: dark){:root{--text:#e6e9f0;--muted:#98a2b3;--line:#2a3040;--surface:#141a24;--bg:#0d1117;--danger:#ff8a80;--warning:#ffb74d;--success:#6fcf97}.chips i{background:#1d2432;color:#c8d0de}.chips i.hds{background:#1b2b45}.tags span{background:#1a2130;border-color:#2a3040}.boundary{background:#231d12;border-color:#5c4a22}.role.missing{border-color:#5c2b28}.role.partial{border-color:#5c4a22}}
  </style></head><body><main><section class="hero"><div class="eyebrow">QualLens · Design Review</div><h1>${escapeHtml(profile.product)} 设计审阅</h1><p>${escapeHtml(profile.modules.join(' · ') || '当前产品')} · ${escapeHtml(profile.devices.join(' · '))}</p></section><section class="metrics"><div class="metric"><b>${profile.pages.length}</b><span>页面</span></div><div class="metric"><b>${profile.components.length}</b><span>组件</span></div><div class="metric"><b>${theme.baseColors}</b><span>颜色 Token</span></div><div class="metric"><b>${audit.findings.length}</b><span>设计发现</span></div></section><section class="panel"><h2>配色与主题</h2><div class="swatches">${swatches || '<p>未读取到颜色资源。</p>'}</div><div class="roles">${roles}</div></section><section class="panel"><h2>页面与组件</h2><div class="pages">${pages || '<p>未读取到页面路由。</p>'}</div></section><section class="panel"><h2>设计发现</h2>${findings ? `<table><thead><tr><th>级别</th><th>发现</th><th>位置</th><th>建议</th></tr></thead><tbody>${findings}</tbody></table>` : '<p>当前规则集未发现可确定的设计问题。</p>'}<div class="boundary">本报告只描述当前工程源码、资源与声明中可复核的事实和启发式候选；不替代真机、读屏、焦点、对比度、字体缩放、RTL 或 ATS 验收。</div></section></main></body></html>`;
}

function renderReviewMarkdownReport(profile: DesignProfile, audit: DesignAudit, theme: DesignThemeAnalysis): string {
  if (!audit.groups?.length && !audit.coverage?.length) return renderReviewMarkdown(profile, audit, theme);
  const lines = [`# ${profile.product} 设计审阅报告`, '',
    `- 产品：${profile.product}`,
    `- 模块：${profile.modules.join('、') || '未识别'}`,
    `- 目标设备：${profile.devices.join('、')}`,
    ...reviewScopeLines(profile).map(line => `- ${line}`),
    `- 页面：${profile.pages.length} 个`,
    `- 颜色 Token：${theme.baseColors} 个，其中深色覆盖 ${theme.darkColors} 个`,
    `- 问题组：${audit.groups.length} 组，原始发现 ${audit.findings.length} 项，整改行动 ${audit.summary.actionCount ?? '未知'} 项`,
    `- 高危：${audit.summary.high}，中危：${audit.summary.medium}，低危：${audit.summary.low}`,
    `- 已检查规则：${audit.summary.checkedRules}，启发式规则：${audit.summary.partialRules}，待运行验证：${audit.summary.unverifiedRules}`,
    `- 运行验证：已通过 ${audit.summary.verifiedChecks ?? 0}，失败 ${audit.summary.failedChecks ?? 0}`, '',
    '## 关系覆盖矩阵', '',
    '| 关系 | 页面 | 状态 | 证据 | 发现 |', '| --- | --- | --- | --- | --- |',
    ...audit.relationshipCoverage.map(item => `| ${item.title} | ${item.page} | ${item.status} | ${item.evidence} | ${item.findingCount} |`),
    '', '未检查页不进入通过计数；设备证据与静态结论分栏。', '',
    '## 8 档断点覆盖矩阵', '',
    '| 断点 | 页面 | 状态 | 说明 |', '| --- | --- | --- | --- |',
    ...(audit.breakpointCoverage ?? []).map(item => `| ${item.label} (${item.id}) | ${item.page} | ${item.status} | ${item.usage} |`),
    '', '宽度 5 档与高度 3 档来自 WidthBreakpoint/HeightBreakpoint；静态覆盖不等于逐档运行验证。', '',
    '## 优先整改', ''];
  if (audit.recommendations.length) for (const item of audit.recommendations) lines.push(
    `- **${item.priority} · ${item.title}** ${item.detail}`,
    `  - H7：${item.h7Rules.join('、') || '项目基线'}`,
    `  - 复检：${item.verification}`);
  else lines.push('静态规则未形成整改项；仍需完成下方运行验证清单。');
  lines.push('', '## 审阅覆盖', '', '| 规则 | 状态 | 发现 | H7 | 适用/扫描 |', '| --- | --- | --- | --- | --- |');
  for (const item of audit.coverage) lines.push(`| ${item.title} | ${item.status} | ${item.findingCount} | ${item.h7Rules.join('、') || '项目基线'} | ${item.checkedFiles}/${item.scannedFiles ?? 0} 文件 |`);
  lines.push('', '## 问题分组', '');
  if (!audit.groups.length) lines.push('静态规则未发现可确定问题；这不代表运行体验通过。');
  else for (const group of audit.groups) lines.push(
    `### ${group.title} · ${group.count} 处 · ${group.actionCount ?? '未知'} 项整改行动`, '',
    `- 依据：${group.basisText ?? group.source}`,
    `- 级别：${group.severity.toUpperCase()}；维度：${group.dimension}；置信度：${group.confidence.toFixed(2)}`,
    `- H7：${group.h7Rules.join('、') || '项目基线'}`,
    `- 文件：${group.files.join('、')}`,
    `- 页面：${group.pages.join('、') || '共享组件或未绑定页面'}`,
    `- 影响：${group.impact}`,
    `- 建议：${group.suggestion}`,
    `- 复检：${group.verification}`,
    ...group.occurrences.slice(0, 6).map(item => `- 证据：${item.file}:${item.line} · ${item.message}`), '');
  lines.push('## 运行验证清单', '');
  const checkMark: Record<string, string> = { passed: '[x]', failed: '[!]', unverified: '[ ]' };
  for (const item of audit.verification) {
    const evidence = item.evidence
      ? ` 证据：${[item.evidence.level, item.evidence.device, item.evidence.command].filter(Boolean).join(' · ')}${item.evidence.note ? ` · ${item.evidence.note}` : ''}`
      : '';
    lines.push(`- ${checkMark[item.status] ?? '[ ]'} **${item.title}** ${item.reason} 方法：${item.method}${evidence}${item.evidenceGap ? ` 待核：${item.evidenceGap}` : ''}`);
  }
  if (audit.contract) {
    lines.push('', '## 设计合同比对', '',
      `- 命中页面：${audit.contract.matchedPages.join('、') || '无'}`,
      `- 合同未实现：${audit.contract.missingPages.join('、') || '无'}`,
      ...(audit.contract.uncheckedPages?.length ? [`- 本轮未审阅：${audit.contract.uncheckedPages.join('、')}`] : []),
      `- 代码多出页面：${audit.contract.extraPages.join('、') || '无'}`);
    for (const item of audit.contract.missingStates) lines.push(`- ${item.page} 缺少状态：${item.states.join('、')}`);
    for (const item of audit.contract.missingComponents) lines.push(`- ${item.page} 未使用组件：${item.components.join('、')}`);
    if (audit.contract.naWithoutReason.length) lines.push(`- 不适用项缺少依据：${audit.contract.naWithoutReason.join('、')}`);
  }
  if (audit.baseline) {
    lines.push('', '## 基线', '',
      `- 基线文件：${audit.baseline.file}（${audit.baseline.present ? `${audit.baseline.entries} 条` : '未找到'}）`,
      `- 已接受抑制：${audit.baseline.suppressed}，新增发现：${audit.baseline.fresh}，过期：${audit.baseline.expired}，未命中：${audit.baseline.stale}`);
  }
  if (audit.comparison) lines.push('', '## 复检对照', '', `- ${audit.comparison.previous}：${comparisonLabel(audit.comparison)}`);
  lines.push('', '## 配色与主题', '');
  if (profile.visualSystem.colors.length) lines.push('| 颜色 | 浅色值 | 深色值 |', '| --- | --- | --- |',
    ...profile.visualSystem.colors.slice(0, 80).map(color => `| ${color.name} | ${color.value} | ${color.dark ?? '待确认'} |`), '');
  else lines.push('未读取到颜色资源。');
  lines.push('', '### 语义角色覆盖', '');
  for (const role of theme.semanticRoles) lines.push(`- ${role.role}：${role.token ? `\`${role.token}\` ${role.value ?? ''}${role.dark ? ` / dark ${role.dark}` : ' / 深色待确认'}` : '未找到对应 Token'}`);
  lines.push('', '## 页面与组件', '');
  for (const page of profile.pages) lines.push(`### ${page.title}`, `- 路由：\`${page.route}\``, `- 模块：\`${page.module}\``,
    `- 组件：${page.components.length ? page.components.join('、') : '待确认'}`, `- HDS：${page.hdsComponents.length ? page.hdsComponents.join('、') : '未识别'}`,
    `- 状态线索：${page.states.join('、')}`, '');
  lines.push('## 证据边界', '',
    '本报告只描述当前工程源码、资源与声明中可复核的事实和启发式候选；静态审阅不能替代真机、读屏、焦点、对比度、字体缩放、RTL、性能或 ATS 验收。');
  return lines.join('\n') + '\n';
}

function reviewScopeLines(profile: DesignProfile): string[] {
  const selection = profile.pageSelection;
  return [...(profile.includeTests ? ['源码范围：包含测试源，不作为发布产品审阅。'] : []),
    ...(selection?.requested ? [`请求页面：${selection.requested.join('、') || '（空）'}`,
      `实际审阅：${selection.matched.join('、') || '无'}`, `未匹配：${selection.unmatched.join('、') || '无'}`] : []),
    ...(selection?.omitted ? [`页面清单达到上限，另有 ${selection.omitted} 个页面未列入清单。`] : [])];
}

function renderReviewHtmlReport(profile: DesignProfile, audit: DesignAudit, theme: DesignThemeAnalysis): string {
  if (!audit.groups?.length && !audit.coverage?.length) return renderReviewHtml(profile, audit, theme);
  const accent = profile.visualSystem.accent;
  const summary = audit.summary;
  const statusLabel: Record<string, string> = { checked: '已检查', partial: '启发式', unverified: '待运行验证', 'not-applicable': '不适用' };
  const swatches = profile.visualSystem.colors.slice(0, 80).map(color => `<div class="swatch"><span style="background:${escapeHtml(color.value)}"></span><div><b>${escapeHtml(color.name)}</b><small>${escapeHtml(color.value)}${color.dark ? ` · dark ${escapeHtml(color.dark)}` : ' · 深色待确认'}</small></div></div>`).join('');
  const roles = theme.semanticRoles.map(role => `<div class="role ${role.status}"><b>${escapeHtml(role.role)}</b><span>${escapeHtml(role.token ?? '未找到')}</span><small>${role.status === 'checked' ? '已覆盖深浅色' : role.status === 'partial' ? '深色待确认' : '未找到语义 Token'}</small></div>`).join('');
  const recommendations = audit.recommendations.length ? audit.recommendations.map(item => `<article class="recommendation ${item.priority.toLowerCase()}"><div class="recommendation-head"><span class="priority">${escapeHtml(item.priority)}</span><h3>${escapeHtml(item.title)}</h3></div><p>${escapeHtml(item.detail)}</p><small>H7：${escapeHtml(item.h7Rules.join('、') || '项目基线')} · ${escapeHtml(item.verification)}</small></article>`).join('') : '<p class="muted">静态规则未形成整改项；仍需完成运行验证清单。</p>';
  const coverage = audit.coverage.map(item => `<article class="coverage-item ${item.status}"><div><b>${escapeHtml(item.title)}</b><small>${escapeHtml(item.dimension)} · ${escapeHtml(item.h7Rules.join('、') || '项目基线')}</small></div><span>${escapeHtml(statusLabel[item.status] ?? item.status)}</span><em>${item.findingCount} 项 / ${item.checkedFiles} 文件</em></article>`).join('');
  const relationshipLabel: Record<string, string> = { checked: '已检查', partial: '启发式', 'not-checked': '未检查' };
  const relationships = audit.relationshipCoverage.map(item =>
    `<article class="coverage-item ${item.status === 'not-checked' ? 'unverified' : item.status === 'partial' ? 'partial' : 'checked'}"><div><b>${escapeHtml(item.title)}</b><small>${escapeHtml(item.page)} · ${escapeHtml(item.evidence)}</small></div><span>${escapeHtml(relationshipLabel[item.status] ?? item.status)}</span><em>${item.findingCount} 项</em></article>`).join('');
  const groups = audit.groups.length ? audit.groups.map(group => `<article class="issue ${group.severity}"><div class="issue-head"><div><span class="severity ${group.severity}">${escapeHtml(group.severity)}</span><h3>${escapeHtml(group.title)}</h3></div><b>${group.count} 处 · ${group.actionCount ?? '未知'} 项整改行动</b></div><div class="tags"><span>${escapeHtml(group.ruleId)}</span>${group.h7Rules.map(item => `<span>${escapeHtml(item)}</span>`).join('')}<span>置信度 ${group.confidence.toFixed(2)}</span></div><p>${escapeHtml(group.message)}</p><dl><dt>依据</dt><dd>${escapeHtml(group.basisText ?? group.source)}</dd><dt>影响</dt><dd>${escapeHtml(group.impact)}</dd><dt>建议</dt><dd>${escapeHtml(group.suggestion)}</dd><dt>复检</dt><dd>${escapeHtml(group.verification)}</dd><dt>范围</dt><dd>${escapeHtml(group.files.join('、'))}${group.pages.length ? ` · ${escapeHtml(group.pages.join('、'))}` : ''}</dd></dl><div class="occurrences">${group.occurrences.slice(0, 6).map(item => `<code>${escapeHtml(item.file)}:${item.line}</code><span>${escapeHtml(item.message)}</span>`).join('')}</div></article>`).join('') : '<p class="muted">静态规则未发现可确定问题；这不代表运行体验通过。</p>';
  const verification = audit.verification.map(item => `<li class="${item.status}"><b>${escapeHtml(item.title)}</b><span>${escapeHtml(item.reason)}</span><small>${escapeHtml(item.method)}</small>${item.evidence ? `<em>${escapeHtml([item.evidence.level, item.evidence.device, item.evidence.command].filter(Boolean).join(' · '))}</em>` : ''}${item.evidenceGap ? `<em>${escapeHtml(item.evidenceGap)}</em>` : ''}</li>`).join('');
  const contractPanel = audit.contract ? `<section class="panel"><h2>设计合同比对</h2><dl class="issue"><dt>命中页面</dt><dd>${escapeHtml(audit.contract.matchedPages.join('、') || '无')}</dd><dt>合同未实现</dt><dd>${escapeHtml(audit.contract.missingPages.join('、') || '无')}</dd>${audit.contract.uncheckedPages?.length ? `<dt>本轮未审阅</dt><dd>${escapeHtml(audit.contract.uncheckedPages.join('、'))}</dd>` : ''}<dt>代码多出页面</dt><dd>${escapeHtml(audit.contract.extraPages.join('、') || '无')}</dd>${audit.contract.missingStates.map(item => `<dt>${escapeHtml(item.page)}</dt><dd>缺少状态：${escapeHtml(item.states.join('、'))}</dd>`).join('')}${audit.contract.missingComponents.map(item => `<dt>${escapeHtml(item.page)}</dt><dd>未使用组件：${escapeHtml(item.components.join('、'))}</dd>`).join('')}</dl></section>` : '';
  const baselinePanel = (audit.baseline ? `<section class="panel"><h2>基线</h2><dl class="issue"><dt>基线文件</dt><dd>${escapeHtml(audit.baseline.file)}（${audit.baseline.present ? `${audit.baseline.entries} 条` : '未找到'}）</dd><dt>已接受抑制</dt><dd>${audit.baseline.suppressed}</dd><dt>新增发现</dt><dd>${audit.baseline.fresh}</dd><dt>过期/未命中</dt><dd>${audit.baseline.expired} / ${audit.baseline.stale}</dd></dl></section>` : '') +
    (audit.comparison ? `<section class="panel"><h2>复检对照</h2><p>${escapeHtml(comparisonLabel(audit.comparison))}</p></section>` : '');
  const pages = reviewScopeLines(profile).map(line => `<p>${escapeHtml(line)}</p>`).join('') +
    profile.pages.map(page => `<article class="page"><div class="page-head"><h3>${escapeHtml(page.title)}</h3><span>${escapeHtml(page.route)}</span></div><p>${escapeHtml(page.module)}</p><div class="chips">${page.components.slice(0, 10).map(name => `<i>${escapeHtml(name)}</i>`).join('')}${page.hdsComponents.slice(0, 6).map(name => `<i class="hds">${escapeHtml(name)}</i>`).join('')}</div><small>${escapeHtml(page.states.join(' · '))}</small></article>`).join('');
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(profile.product)} · 设计审阅报告</title><style>${REVIEW_READABILITY}
  :root{--accent:${escapeHtml(accent)};--text:#172033;--muted:#667085;--line:#e1e7f0;--surface:#fff;--bg:#f4f6fa;--danger:#b42318;--warning:#9a5b00;--success:#26734d;--info:#2457a6}*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font-family:"HarmonyOS Sans","HarmonyOS Sans SC",system-ui,sans-serif;line-height:1.55}main{max-width:1180px;margin:0 auto;padding:36px 22px 70px}.hero{padding:30px 32px;background:var(--surface);border:1px solid var(--line);border-radius:14px;box-shadow:0 14px 36px rgba(25,40,70,.07)}.eyebrow{font-size:11px;letter-spacing:.12em;color:var(--accent);font-weight:750;text-transform:uppercase}.hero h1{font-size:30px;line-height:1.2;margin:8px 0}.hero p,.muted{color:var(--muted);margin:0}.hero-meta{display:flex;gap:8px;flex-wrap:wrap;margin-top:14px}.pill{border:1px solid var(--line);border-radius:999px;padding:4px 9px;font-size:10px;color:var(--muted)}.metrics{display:grid;grid-template-columns:repeat(6,1fr);gap:10px;margin:16px 0}.metric,.panel{background:var(--surface);border:1px solid var(--line);border-radius:12px}.metric{padding:14px}.metric b{font-size:23px;display:block}.metric span{font-size:10px;color:var(--muted)}.panel{padding:20px;margin-top:16px}.panel h2{font-size:17px;margin:0 0 14px}.recommendations{display:grid;gap:9px}.recommendation{border:1px solid var(--line);border-left:4px solid var(--info);border-radius:8px;padding:13px 15px}.recommendation.p0{border-left-color:var(--danger)}.recommendation.p1{border-left-color:var(--warning)}.recommendation.p2{border-left-color:var(--success)}.recommendation-head{display:flex;align-items:center;gap:8px}.recommendation h3{font-size:13px;margin:0}.priority{font-size:9px;font-weight:800;color:var(--muted)}.recommendation p{font-size:11px;color:var(--muted);margin:5px 0}.recommendation small{font-size:10px;color:var(--muted)}.coverage{display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:7px}.coverage-item{display:grid;grid-template-columns:1fr auto;gap:2px 8px;border:1px solid var(--line);border-radius:8px;padding:9px 10px}.coverage-item b{font-size:11px;display:block}.coverage-item small{font-size:9px;color:var(--muted)}.coverage-item>span{font-size:9px;font-weight:750;color:var(--info)}.coverage-item em{font-size:9px;color:var(--muted);font-style:normal;grid-column:1/-1}.coverage-item.unverified>span{color:var(--warning)}.coverage-item.not-applicable{opacity:.72}.issues{display:grid;gap:10px}.issue{border:1px solid var(--line);border-left:4px solid var(--success);border-radius:8px;padding:14px 16px}.issue.high{border-left-color:var(--danger)}.issue.medium{border-left-color:var(--warning)}.issue-head{display:flex;justify-content:space-between;gap:10px;align-items:flex-start}.issue h3{font-size:14px;margin:3px 0 0}.issue-head>b{font-size:11px;color:var(--muted)}.severity{text-transform:uppercase;font-size:9px;font-weight:800}.severity.high{color:var(--danger)}.severity.medium{color:var(--warning)}.severity.low{color:var(--success)}.tags{display:flex;gap:4px;flex-wrap:wrap;margin-top:7px}.tags span{font-size:9px;color:var(--muted);background:#f2f5f9;border-radius:999px;padding:2px 6px}.issue p{font-size:11px;color:var(--muted);margin:8px 0}.issue dl{display:grid;grid-template-columns:52px 1fr;gap:3px 8px;margin:0;font-size:10px}.issue dt{color:var(--muted);font-weight:700}.issue dd{margin:0}.occurrences{display:grid;gap:3px;margin-top:8px}.occurrences code{font-size:9px;color:var(--accent)}.occurrences span{font-size:10px;color:var(--muted)}.swatches{display:grid;grid-template-columns:repeat(auto-fill,minmax(180px,1fr));gap:8px}.swatch{display:flex;gap:8px;align-items:center;padding:7px;border:1px solid var(--line);border-radius:8px}.swatch>span{width:34px;height:34px;border-radius:7px;flex:none;border:1px solid rgba(0,0,0,.08)}.swatch b,.swatch small{display:block;font-size:10px}.swatch small{font-size:9px;color:var(--muted)}.roles{display:grid;grid-template-columns:repeat(auto-fill,minmax(155px,1fr));gap:7px;margin-top:14px}.role{padding:9px;border:1px solid var(--line);border-radius:8px}.role b,.role span,.role small{display:block}.role b{font-size:10px}.role span{font-size:10px;color:var(--accent);overflow:hidden;text-overflow:ellipsis}.role small{font-size:9px;color:var(--muted)}.role.missing{border-color:#f0c8c5}.role.partial{border-color:#ecd3a4}.pages{display:grid;grid-template-columns:repeat(auto-fill,minmax(250px,1fr));gap:8px}.page{padding:12px;border:1px solid var(--line);border-radius:8px}.page-head{display:flex;justify-content:space-between;gap:8px}.page h3{font-size:13px;margin:0}.page-head span{font-size:9px;color:var(--muted);max-width:50%;overflow:hidden;text-overflow:ellipsis}.page p{font-size:9px;color:var(--muted);margin:4px 0 8px}.chips{display:flex;flex-wrap:wrap;gap:4px}.chips i{font-style:normal;font-size:9px;padding:2px 6px;border-radius:999px;background:#eef2f8;color:#45536a}.chips i.hds{background:#e8f0ff;color:var(--info)}.page>small{display:block;margin-top:8px;font-size:9px;color:var(--muted)}.verification{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:7px;padding:0;margin:0;list-style:none}.verification li{border:1px solid var(--line);border-radius:8px;padding:10px}.verification b,.verification span,.verification small{display:block}.verification b{font-size:11px}.verification span{font-size:10px;color:var(--muted);margin-top:3px}.verification small{font-size:9px;color:var(--muted);margin-top:5px}.verification em{display:block;font-size:9px;color:var(--info);font-style:normal;margin-top:4px}.verification li.passed{border-color:#b7e0c7}.verification li.failed{border-color:#f0c8c5}.boundary{margin-top:16px;padding:12px 14px;border:1px solid #ecd3a4;border-radius:8px;background:#fff9ed;color:#755c20;font-size:10px}@media(max-width:760px){main{padding:18px 12px 40px}.hero{padding:22px}.hero h1{font-size:25px}.metrics{grid-template-columns:repeat(2,1fr)}.panel{padding:15px}.issue dl{grid-template-columns:44px 1fr}}
@media (prefers-color-scheme: dark){:root{--text:#e6e9f0;--muted:#98a2b3;--line:#2a3040;--surface:#141a24;--bg:#0d1117;--danger:#ff8a80;--warning:#ffb74d;--success:#6fcf97}.chips i{background:#1d2432;color:#c8d0de}.chips i.hds{background:#1b2b45}.tags span{background:#1a2130;border-color:#2a3040}.boundary{background:#231d12;border-color:#5c4a22}.role.missing{border-color:#5c2b28}.role.partial{border-color:#5c4a22}}
  </style></head><body><main><section class="hero"><div class="eyebrow">QualLens · Design Review</div><h1>${escapeHtml(profile.product)} 设计审阅</h1><p>${escapeHtml(profile.modules.join(' · ') || '当前产品')}</p><div class="hero-meta"><span class="pill">${escapeHtml(profile.devices.join(' · '))}</span><span class="pill">${profile.pages.length} 个页面</span><span class="pill">${theme.baseColors} 个颜色 Token</span><span class="pill">规则 ${DESIGN_RULE_VERSION}</span></div></section><section class="metrics"><div class="metric"><b>${audit.findings.length} / ${summary.actionCount ?? '未知'}</b><span>原始发现 / 整改行动</span></div><div class="metric"><b>${summary.high}</b><span>高危发现</span></div><div class="metric"><b>${summary.medium}</b><span>中危发现</span></div><div class="metric"><b>${summary.low}</b><span>低危发现</span></div><div class="metric"><b>${summary.checkedRules}</b><span>已检查规则</span></div><div class="metric"><b>${summary.unverifiedRules}</b><span>待运行验证</span></div></section><section class="panel"><h2>关系覆盖矩阵</h2><div class="coverage">${relationships || '<p class="muted">未识别页面，关系覆盖未检查。</p>'}</div><p class="muted">未检查页不进入通过计数；设备证据与静态结论分栏。</p></section><section class="panel"><h2>优先整改</h2><div class="recommendations">${recommendations}</div></section><section class="panel"><h2>审阅覆盖</h2><div class="coverage">${coverage}</div></section><section class="panel"><h2>问题分组</h2><div class="issues">${groups}</div></section><section class="panel"><h2>运行验证清单</h2><ul class="verification">${verification}</ul></section>${contractPanel}${baselinePanel}<section class="panel"><h2>配色与主题</h2><div class="swatches">${swatches || '<p class="muted">未读取到颜色资源。</p>'}</div><div class="roles">${roles}</div></section><section class="panel"><h2>页面与组件</h2><div class="pages">${pages || '<p class="muted">未读取到页面路由。</p>'}</div></section><div class="boundary">本报告只描述当前工程源码、资源与声明中可复核的事实和启发式候选；静态审阅不能替代真机、读屏、焦点、对比度、字体缩放、RTL、性能或 ATS 验收。请按“运行验证清单”完成最终确认。</div></main></body></html>`;
}

/** Review-only task: reads the current product and emits an evidence-bounded report. */
export async function designReview(input: DesignReviewInput): Promise<QualityRun> {
  if (typeof input.projectRoot !== 'string' || !input.projectRoot.trim()) throw Error('INPUT: projectRoot');
  const selectedDevices = validDevices(input.devices);
  if (input.pages !== undefined && (!Array.isArray(input.pages) || input.pages.length > 64 ||
    input.pages.some(page => typeof page !== 'string' || !page.trim() || page.length > 1024))) throw Error('DESIGN_PAGES');
  if (input.includeTests !== undefined && typeof input.includeTests !== 'boolean') throw Error('DESIGN_TEST_SCOPE');
  const root = await fs.realpath(input.projectRoot);
  const artifact = input.contractArtifact;
  if (artifact !== undefined && (input.contract !== undefined || typeof artifact?.path !== 'string' ||
    !/^\.quallens\/artifacts\/ui-design\/[A-Za-z0-9-]{8,128}\/design-contract\.json$/.test(artifact.path)))
    throw Error('DESIGN_CONTRACT: 需要有效的受管设计合同');
  const contract = artifact ? normalizeDesignContract(JSON.parse(
    (await readManagedArtifact(root, artifact, 512 * 1024, input.signal)).toString('utf8')))
    : input.contract === undefined ? undefined : await readDesignContract(root, input.contract);
  const requestedDevices = input.devices ?? (artifact ? contract?.devices : undefined);
  const devices = input.devices === undefined && requestedDevices ? validDevices(requestedDevices) : selectedDevices;
  const startedAt = new Date().toISOString();
  const limits = qualityLimits({ maxFiles: 5000, maxBytes: 32 * 1024 * 1024 });
  const context = await projectContext(root);
  const scope = await resolveQualityScope(root, { context, product: input.product, mode: 'product', signal: input.signal });
  const project = await readQualityProject(root, limits, [], input.signal, false, false,
    scope.selectedModules.map(module => module.path));
  for (const source of scope.sourceRoots) {
    checkCancelled(input.signal);
    if (source.endsWith('.ets')) await project.reader.read(source, true);
    else await project.reader.walk(source, 'sources');
  }
  if (input.includeTests) for (const module of project.modules) {
    for (const directory of ['ohosTest', 'test']) await project.reader.walk(`${module}/src/${directory}`, 'sources', true);
  }
  const product = input.product ? context.products.find(item => item.name === input.product) :
    context.products.length === 1 ? context.products[0] : undefined;
  const parser = discoverParser();
  const modules = await readModules(project.reader.files, project.reader);
  const inSourceScope = (file: string) => input.includeTests === true || !isTestPath(file);
  const productFiles = project.reader.files.filter(snapshot => inSourceScope(snapshot.file));
  // Page selectors narrow static findings, not the source identity of the running build.
  const sourceHash = stableHash(productFiles.map(file => [file.file, file.contentHash]).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0));
  const { pages, selection, routingGaps } = collectPages(productFiles, modules, project.forms, input.pages, parser);
  const pageFiles = input.pages === undefined ? undefined : new Set(selection.matched);
  const files = pageFiles ? productFiles.filter(item => pageFiles.has(item.file)) : productFiles;
  const identities = project.reader.identities.filter(item => inSourceScope(item.file) && (!pageFiles || pageFiles.has(item.file)));
  const components = [...new Set(files.flatMap(snapshot => {
    if (!snapshot.file.endsWith('.ets')) return [];
    const ast = parser.parse(snapshot.file, snapshot.text);
    if (ast.parseDiagnostics.length) return [];
    const names: string[] = [];
    walk(parser, ast, node => { const name = componentName(parser, node, ast); if (name && COMPONENT_NAMES.has(name)) names.push(name); });
    return names;
  }))].sort();
  const hdsComponents = components.filter(name => name.startsWith('Hds'));
  const tokens = readTokens(files);
  const declaredDeviceTypes = [...new Set(modules.flatMap(module => module.deviceTypes))];
  const resolvedDevices = requestedDevices || !declaredDeviceTypes.length ? devices :
    [...new Set(declaredDeviceTypes.map(type => platformDesignDevice(type)!))];
  const locales = [...new Set(productFiles.flatMap(file => {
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
    declaredDeviceTypes, locales, pages, pageSelection: selection, ...(input.includeTests ? { includeTests: true } : {}),
    components, hdsComponents, visualSystem: tokens, sourceFiles: identities.length };
  const selectionGaps = selection.unmatched.map(name => `未匹配请求页面：${name}`);
  if (selection.requested?.length === 0) selectionGaps.push('页面筛选为空，未审阅任何页面。');
  if (selection.omitted) selectionGaps.push(`页面清单截断：${selection.omitted} 个页面超出上限。`);
  const run: QualityRun = { schemaVersion: SCHEMA_VERSION, runId: randomUUID(), taskType: 'design-review', producer: `core@${CORE_VERSION}`,
    projectId: contentHash(root), scope: identities.map(file => file.file), inputHash: '',
    environment: { coreVersion: CORE_VERSION, rulesVersion: DESIGN_RULE_VERSION, product: product?.name ?? null,
      targetApi: product?.targetApi ?? null, compatibleApi: product?.compatibleApi ?? null, parserVersion: parser.sdkVersion,
      devices: resolvedDevices }, status: 'completed', startedAt, finishedAt: '', findings: [], evidence: [],
    missing: [...selectionGaps, ...routingGaps, ...project.reader.missing, ...scope.missing, ...scope.errors, ...parser.configWarnings], errors: [] };
  const evidencePath = input.evidence ??
    ((await fs.stat(path.join(root, DESIGN_EVIDENCE_RELATIVE_PATH)).catch(() => undefined))?.isFile()
      ? DESIGN_EVIDENCE_RELATIVE_PATH : undefined);
  const evidence = evidencePath === undefined ? undefined
    : normalizeDesignEvidence(await readProjectJson(root, evidencePath, MAX_EVIDENCE_BYTES, 'DESIGN_EVIDENCE'));
  if (evidence?.projectId && evidence.projectId !== run.projectId)
    throw Error('DESIGN_EVIDENCE: projectId 与当前工程不匹配');
  const baseline = input.baseline
    ? (await readBaseline(root, typeof input.baseline === 'string' ? input.baseline : undefined, { required: true })).file
    : undefined;
  if (baseline && baseline.projectId !== run.projectId) throw Error('DESIGN_BASELINE: 基线与当前工程不匹配');
  const audit = auditProject(run, files, pages, parser, resolvedDevices, tokens, profile, { sourceHash,
    ...(baseline ? { baseline } : {}), ...(evidence ? { evidence } : {}), ...(contract ? { contract } : {})
  });
  const comparisonKey = stableHash({ project: run.projectId, rules: DESIGN_RULE_VERSION, producer: run.producer,
    product: run.environment.product, api: run.environment.targetApi, compatibleApi: run.environment.compatibleApi,
    parser: run.environment.parserVersion, modules: [...project.modules].sort(), devices: [...resolvedDevices].sort(),
    ...(input.includeTests ? { includeTests: true } : {}),
    pageSelection: [...new Set(input.pages ?? [])].sort(), pages: pages.map(page => [page.file, page.route]).sort(),
    contract: audit.contractHash ?? null });
  const comparisonEligible = run.missing.length === 0 && run.errors.length === 0 && !baseline;
  const reviewOptions: DesignReviewData['reviewOptions'] = {
    ...(input.product !== undefined ? { product: input.product } : {}),
    ...(input.devices !== undefined ? { devices: input.devices } : {}),
    ...(input.pages !== undefined ? { pages: input.pages } : {}),
    ...(input.includeTests ? { includeTests: true } : {}),
    ...(input.evidence !== undefined ? { evidence: input.evidence } : {}),
    ...(input.contract !== undefined ? { contract: input.contract } : {}),
    ...(artifact ? { contractArtifact: artifact } : {})
  };
  if (input.previous !== undefined) audit.comparison = await compareDesignReview(root, input.previous, comparisonKey,
    comparisonEligible, audit.findings);
  const theme = analyzeTheme(files, profile, audit);
  const html = renderReviewHtmlReport(profile, audit, theme);
  const markdown = renderReviewMarkdownReport(profile, audit, theme);
  const json = JSON.stringify({ schema: 'quallens.design-review/1.0', runId: run.runId, comparisonKey,
    comparisonEligible, reviewOptions, generatedAt: startedAt, profile, audit, theme }, null, 2);
  const summary = `设计审阅${run.missing.length ? '（范围不完整）' : ''} · ${pages.length} 个页面 · ${theme.baseColors} 个颜色 Token · ${audit.groups.length} 组问题 · 原始发现 ${audit.findings.length} 处 · 整改行动 ${audit.summary.actionCount} 项 · 高危 ${audit.summary.high}`;
  const inputHash = stableHash({ profile, sourceHash, audit: audit.rules, theme, files: identities, rules: DESIGN_RULE_VERSION,
    contract: audit.contractHash ?? null, evidence: evidence ?? null, baseline: baseline ?? null, comparison: audit.comparison ?? null });
  run.inputHash = inputHash;
  run.environment.configurationHash = context.inputHash;
  run.environment.moduleScopeHash = stableHash(project.modules);
  run.evidence = identities.slice(0, 500).map((file, index) => ({ id: `design-review-source-${index}`,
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
    comparisonEligible, reviewOptions,
    qualityInputs: { files: identities, missing: project.reader.missing, missingEn: project.reader.missingEn },
    artifactsRoot: written.root, artifacts: written.artifacts, html, markdown, json };
  run.data = data;
  return run;
}

export { DESIGN_GEOMETRY_EXCEPTIONS, DESIGN_RULES, DESIGN_RULE_VERSION, DESIGN_STYLE_BASELINE, DESIGN_VERIFICATION_MATRIX };
