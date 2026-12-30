import { LineIndex, stableHash, type Finding, type QualityRun, type TextSnapshot } from '@quallens/contracts';
import type { AstNode } from './parser.js';
import { type QualityInputFile } from './quality-inputs.js';
import type { ModuleScope } from './module-scope.js';
import { qualityRuleMetadata, scanRuleDetails } from './quality-rule-registry.js';
import { qualityExcludeMatch, type QualityExcludeConfig, type QualityExcludeMatch } from './quality-exclude.js';
import { isTestPath } from './test-files.js';
import { scanActionSummary } from './quality-actions.js';

export type QualityDimensionId = 'arkts-contract' | 'nesting' | 'state-granularity' | 'common-attributes' | 'page-performance' |
  'leak-lifecycle' |
  'component-spec' | 'concurrency' | 'api-deprecation' | 'dependencies' | 'ohpm-size' | 'localization' | 'color-modes';
export interface QualityDimension {
  id: QualityDimensionId; title: string; titleEn: string; mode: 'static';
  status: 'checked' | 'risk' | 'partial' | 'missing'; findingIds: string[];
  checkedFiles: string[]; missing: string[]; missingEn: string[]; metrics: Record<string, number | string | boolean>;
}
export interface ScanQualityData {
  timings?: Record<string, number>;
  qualitySchemaVersion: '1.0'; scanScope: 'current-file' | 'project'; qualityDimensions: QualityDimension[];
  qualityInputs: { files: QualityInputFile[]; missing: string[]; missingEn: string[] };
  ruleDetails?: ReturnType<typeof scanRuleDetails>;
  actionSummary?: ReturnType<typeof scanActionSummary>;
  moduleScope?: ModuleScope;
  /** Findings removed from the product result, split by reason. */
  excluded?: { test: number; configured: number; reasons: { pattern: string; reason: string; count: number }[] };
  /** File-level cache reuse. Cached analysis is still bound to the current content hash. */
  incremental?: { enabled: boolean; status: 'disabled' | 'miss' | 'partial' | 'hit' | 'invalidated' | 'corrupt' | 'schema';
    files: number; hits: number; misses: number; entries: number; saved: number; bytes: number; truncated: boolean };
  /** Supplementary-scan composition; present only for batched scans. */
  batches?: { index: number; files: number; findings: number; evidence: number; status: string; inputHash: string;
    timings: Record<string, number>; incremental: ScanQualityData['incremental'] | null }[];
  /** 官方 DevEco CLI 检查合并结果；仅显式 --official 时存在。 */
  official?: { status: 'completed' | 'incomplete' | 'unavailable'; sources: string[]; diagnostics: number;
    added: number; deduped: number; conflicts: number; missing: string[] };
  /** 按来源分组的官方检查摘要；`--official` 与 `--compat-target` 可同时存在。 */
  officialSources?: Record<string, NonNullable<ScanQualityData['official']>>;
}
export const MAX_QUALITY_FINDINGS = 2000;
const titles: [QualityDimensionId, string, string][] = [
  ['arkts-contract', 'ArkTS 契约', 'ArkTS Contract'],
  ['nesting', '组件嵌套', 'Component Nesting'], ['state-granularity', '状态更新粒度', 'State Update Granularity'],
  ['common-attributes', '通用属性支持', 'Common Attribute Support'], ['page-performance', '页面静态性能风险', 'Static Page Performance Risks'],
  ['component-spec', '组件规范', 'Component Contracts'], ['concurrency', '并发与线程', 'Concurrency & Threads'],
  ['api-deprecation', '废弃 API', 'Deprecated APIs'], ['dependencies', '依赖质量', 'Dependency Quality'],
  ['ohpm-size', 'ohpm 静态体积风险', 'Static ohpm Size Risks'], ['localization', '多语言完整度', 'Localization Coverage'],
  ['color-modes', '深浅色完整度', 'Color Mode Coverage'],
  ['leak-lifecycle', '资源生命周期泄漏线索', 'Resource Lifecycle Leak Leads']
];
export class QualityAnalysis {
  /** 跳过格式空白，保留字面量内容与词法分界；方法和组件改名后需重新确认。 */
  semanticAnchor(node: AstNode, source: AstNode): string {
    const owners: string[] = [];
    let expr = node;
    while (expr.parent && expr.parent.expression === expr && expr.parent.kind !== source.kind) expr = expr.parent;
    for (let p = node.parent; p && p !== source; p = p.parent) {
      if (p.name && (p.members || p.parameters || p.declarationList)) owners.push(p.name.getText(source));
    }
    const code: string = expr.getText(source);
    const tokens = code.match(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\x60(?:\\.|[^\x60\\])*\x60|[\w$]+|[^\s]/gu) ?? [];
    return stableHash([owners, tokens]).slice(0, 32);
  }
  readonly data: ScanQualityData;
  private lineSnapshot?: TextSnapshot;
  private lineIndex?: LineIndex;
  private readonly dimensions: Map<QualityDimensionId, QualityDimension>;
  private readonly checkedByDimension = new Map<QualityDimensionId, Set<string>>();
  private lastPath?: string;
  private lastExclusion?: 'test' | QualityExcludeMatch;
  private excludedTests = 0;
  private excludedConfigured = 0;
  private readonly exclusionReasons = new Map<string, { pattern: string; reason: string; count: number }>();
  constructor(readonly run: QualityRun, scope: 'current-file' | 'project', private readonly exclusion?: QualityExcludeConfig) {
    this.data = { qualitySchemaVersion: '1.0', scanScope: scope, qualityInputs: { files: [], missing: [], missingEn: [] },
      qualityDimensions: titles.map(([id, title, titleEn]) => ({ id, title, titleEn, mode: 'static',
        status: 'missing', findingIds: [], checkedFiles: [], missing: [], missingEn: [], metrics: {} })) };
    run.data = this.data;
    this.dimensions = new Map(this.data.qualityDimensions.map(dimension => [dimension.id, dimension]));
    this.missing('page-performance', '未采集真机 Trace、首帧耗时或动态帧率；静态风险不证明实际卡顿',
      'Device Trace, first-frame time and runtime frame rate were not measured; static risks do not prove jank');
    this.missing('ohpm-size', '未执行 ohpm 解析/打包或读取最终 HAP；本地 HAR 字节不是最终包体积',
      'ohpm resolution, packaging and final HAP size were not measured; local HAR bytes are not final package bytes');
  }
  /** 诊断按文件添加；只保留当前快照的行索引，跨文件回访时重新建立。 */
  private position(snapshot: TextSnapshot, offset: number): { line: number; column: number } {
    if (this.lineSnapshot !== snapshot || !this.lineIndex) {
      this.lineSnapshot = snapshot;
      this.lineIndex = new LineIndex(snapshot.text);
    }
    return this.lineIndex.at(offset);
  }
  dimension(id: QualityDimensionId): QualityDimension { return this.dimensions.get(id)!; }
  checked(id: QualityDimensionId, file: string) {
    let seen = this.checkedByDimension.get(id);
    if (!seen) { seen = new Set<string>(); this.checkedByDimension.set(id, seen); }
    if (seen.has(file)) return;
    seen.add(file);
    this.dimension(id).checkedFiles.push(file);
  }
  missing(id: QualityDimensionId, message: string, messageEn: string) {
    const d = this.dimension(id);
    if (!d.missing.includes(message)) { d.missing.push(message); d.missingEn.push(messageEn); }
  }
  private excludedPath(file: string): 'test' | QualityExcludeMatch | undefined {
    if (this.data.scanScope !== 'project') return undefined;
    if (this.lastPath !== file) {
      this.lastPath = file;
      this.lastExclusion = isTestPath(file) ? 'test' : qualityExcludeMatch(file, this.exclusion);
    }
    return this.lastExclusion;
  }
  isExcluded(file: string): boolean { return this.excludedPath(file) !== undefined; }
  excludedSummary(): NonNullable<ScanQualityData['excluded']> {
    return { test: this.excludedTests, configured: this.excludedConfigured,
      reasons: [...this.exclusionReasons.values()].sort((a, b) => a.pattern.localeCompare(b.pattern)).slice(0, 20) };
  }
  capacity(id: QualityDimensionId, file?: string): boolean {
    // 排除文件仍能作为解析上下文；发现计数与业务额度独立。
    const excluded = file === undefined ? undefined : this.excludedPath(file);
    if (excluded === 'test') { this.excludedTests++; return false; }
    if (excluded) {
      this.excludedConfigured++;
      const key = excluded.kind + ':' + excluded.pattern;
      let reason = this.exclusionReasons.get(key);
      if (!reason) {
        reason = { pattern: excluded.pattern, reason: excluded.reason, count: 0 };
        this.exclusionReasons.set(key, reason);
      }
      reason.count++;
      return false;
    }
    if (this.run.findings.length < MAX_QUALITY_FINDINGS) return true;
    const message = `风险数量达到 ${MAX_QUALITY_FINDINGS} 上限，结果未全量输出`;
    if (!this.run.missing.includes(message)) this.run.missing.push(message);
    this.run.status = 'incomplete';
    this.missing(id, message, `The ${MAX_QUALITY_FINDINGS}-finding limit was reached; output is incomplete`);
    return false;
  }
  add(id: QualityDimensionId, snapshot: TextSnapshot, range: { start: number; end: number }, ruleId: string,
    category: Finding['category'], message: string, messageEn: string, suggestion: string, suggestionEn: string,
    applicableVersions: string, confidence = 1): Finding | undefined {
    if (!this.capacity(id, snapshot.file)) return;
    const { source, severity } = qualityRuleMetadata(ruleId);
    const f: Finding = { id: stableHash([ruleId, snapshot.file, range.start, range.end, message]).slice(0, 24),
      ruleId, category, severity, confidence, file: snapshot.file, range, ...this.position(snapshot, range.start),
      message, messageEn, suggestion, suggestionEn, applicableVersions, evidence: [`source:${snapshot.file}:${snapshot.contentHash.slice(0, 12)}`],
      fixCapability: 'manual', status: 'open', ...(source ? { ruleSource: source } : {}) };
    const expression = snapshot.text.slice(range.start, range.end).trim();
    if (expression) f.semanticAnchor = stableHash([expression]).slice(0, 32);
    this.run.findings.push(f);
    this.dimension(id).findingIds.push(f.id);
    return f;
  }
  node(id: QualityDimensionId, snapshot: TextSnapshot, file: AstNode, node: AstNode, ruleId: string,
    category: Finding['category'], message: string, messageEn: string, suggestion: string, suggestionEn: string,
    applicableVersions: string, confidence = 1) {
    if (!this.capacity(id, snapshot.file)) return;
    const finding = this.add(id, snapshot, { start: node.getStart(file), end: node.getEnd() },
      ruleId, category, message, messageEn, suggestion, suggestionEn, applicableVersions, confidence);
    if (finding) finding.semanticAnchor = this.semanticAnchor(node, file);
    return finding;
  }
  finish() {
    if (this.data.scanScope === 'project') this.data.excluded = this.excludedSummary();
    this.data.ruleDetails = scanRuleDetails(this.run.findings);
    this.data.actionSummary = scanActionSummary(this.run.findings);
    // Exclusion filters can remove findings after `add()` recorded their ids.
    // Rebuild the dimension membership from the findings that survived, so a
    // removed test/fixture finding cannot keep a dimension at `risk` or leak
    // into a count that no longer has a corresponding finding.
    const live = new Set(this.run.findings.map(f => f.id));
    const dimensionFindings = new Set<string>();
    for (const d of this.data.qualityDimensions) d.findingIds = d.findingIds.filter(id => {
      if (!live.has(id)) return false;
      dimensionFindings.add(id);
      return true;
    });
    for (const f of this.run.findings) {
      const id = f.ruleId.startsWith('ARKTS-') ? 'arkts-contract' :
        f.ruleId === 'ARKUI-NESTING-DEPTH' ? 'nesting' :
        f.ruleId === 'ARKUI-BUILD-COMPLEXITY' ? 'page-performance' :
        f.category === 'state' ? 'state-granularity' : f.category === 'attribute' ? 'common-attributes' : 'component-spec';
      if (!dimensionFindings.has(f.id)) {
        this.dimension(id).findingIds.push(f.id);
        dimensionFindings.add(f.id);
      }
    }
    for (const d of this.data.qualityDimensions) {
      d.findingIds = [...new Set(d.findingIds)];
      d.checkedFiles.sort();
      d.status = !d.checkedFiles.length ? 'missing' : d.missing.length ? 'partial' : d.findingIds.length ? 'risk' : 'checked';
    }
  }
}
