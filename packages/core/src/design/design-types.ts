import type { Finding } from '@quallens/contracts';
import type { ManagedArtifact } from '../artifacts.js';
import type { BaselineSummary } from '@quallens/contracts';
import type { ScanQualityData } from '../quality-analysis.js';

export const DESIGN_DEVICES = ['phone', 'foldable', 'tablet', 'pc', 'wearable', 'tv', 'cockpit'] as const;
export type DesignDevice = typeof DESIGN_DEVICES[number];

export function platformDesignDevice(value: unknown): DesignDevice | undefined {
  return value === '2in1' ? 'pc' : DESIGN_DEVICES.find(device => device === value);
}

export interface DesignReviewInput {
  projectRoot: string;
  product?: string;
  devices?: DesignDevice[];
  pages?: string[];
  /** Opt in to reviewing test sources of the selected modules, outside product coverage. */
  includeTests?: boolean;
  /** Project-relative JSON file with runtime/device evidence for verification items and rules. */
  evidence?: string;
  /** Project-relative design contract (or ui-design spec JSON) to compare against the implementation. */
  contract?: string;
  /** Generated workbench contract pinned to the artifact reviewed by the user. */
  contractArtifact?: ManagedArtifact;
  /** Apply `.quallens/baseline.json` (or the given project-relative path) to suppress accepted findings. */
  baseline?: boolean | string;
  /** Earlier design review run ID from this project. */
  previous?: string;
  signal?: AbortSignal;
}

export type DesignEvidenceLevel = 'static' | 'compile' | 'runtime' | 'device' | 'cross-device';
export type DesignEvidenceConclusion = 'passed' | 'failed' | 'unverified';

export interface DesignEvidenceEntry {
  id: string;
  level: DesignEvidenceLevel;
  conclusion: DesignEvidenceConclusion;
  device?: string;
  deviceType?: DesignDevice;
  /** Fingerprints of the reviewed input used to produce the running build. */
  sourceHash?: string;
  contractHash?: string;
  /** 实际采集的页面标签集合指纹；小范围成功不能覆盖大范围的失败证据。 */
  pageScopeHash?: string;
  /** Fold state the evidence was captured in (for example `open` or `triple`). */
  state?: string;
  /** Device theme the evidence was captured in; absent means the device's own theme. */
  theme?: 'light' | 'dark';
  command?: string;
  note?: string;
  recordedAt?: string;
}

export interface DesignEvidenceFile {
  schema: 'quallens.design-evidence/1.0';
  projectId?: string;
  entries: DesignEvidenceEntry[];
}

export interface DesignContractPage {
  title: string;
  route?: string;
  pageType?: string;
  states?: string[];
  components?: string[];
}

export interface DesignContract {
  schema: 'quallens.design-contract/1.0';
  title?: string;
  devices?: string[];
  pages: DesignContractPage[];
  selectedRules?: string[];
  naJustifications?: { ruleId: string; reason: string }[];
}

export interface DesignContractComparison {
  matchedPages: string[];
  missingPages: string[];
  uncheckedPages?: string[];
  extraPages: string[];
  missingStates: { page: string; states: string[] }[];
  missingComponents: { page: string; components: string[] }[];
  naWithoutReason: string[];
}
export interface DesignPage {
  id: string;
  title: string;
  route: string;
  module: string;
  file: string;
  components: string[];
  hdsComponents: string[];
  states: string[];
  source: 'route' | 'entry' | 'selected' | 'destination' | 'router-map';
  container?: 'root' | 'destination' | 'form' | 'undeclared';
  component?: string;
}

export interface DesignPageSelection {
  requested?: string[];
  matched: string[];
  unmatched: string[];
  omitted?: number;
}

export interface DesignColorToken { name: string; value: string; file: string; dark?: string }
export interface DesignFloatToken { name: string; value: string; file: string }
export interface DesignTokenSet {
  colors: DesignColorToken[];
  floats: DesignFloatToken[];
  accent: string;
  surface: string;
  text: string;
  fontFamily: string;
}

export interface DesignProfile {
  product: string;
  bundleName?: string;
  targetApi?: number;
  compatibleApi?: number;
  modules: string[];
  devices: DesignDevice[];
  /** Module declarations before platform aliases or explicit review filters are applied. */
  declaredDeviceTypes?: string[];
  pageSelection?: DesignPageSelection;
  includeTests?: boolean;
  locales: string[];
  pages: DesignPage[];
  components: string[];
  hdsComponents: string[];
  visualSystem: DesignTokenSet;
  sourceFiles: number;
}

export interface DesignStyleBaseline {
  version: string;
  spacingScale: readonly number[];
  typeScale: readonly number[];
  motionDurations: readonly number[];
  breakpoints: { compact: number; medium: number; expanded: number };
  minimumTouchTargetVp: number;
  recommendedTouchTargetVp: number;
  fontMinimums: Record<DesignDevice, number>;
  semanticColorRoles: readonly string[];
  hdsComponents: readonly string[];
}

export interface DesignThemeRole {
  role: string;
  token?: string;
  resourceName?: string;
  value?: string;
  dark?: string;
  status: 'checked' | 'partial' | 'missing';
}

export interface DesignThemeAnalysis {
  baseColors: number;
  darkColors: number;
  missingDark: string[];
  semanticRoles: DesignThemeRole[];
  hardcodedColorCount: number;
  colorFiles: string[];
}

export interface DesignIssueOccurrence {
  file: string;
  line: number;
  message: string;
  evidence: string[];
}

export interface DesignIssueGroup {
  id: string;
  ruleId: string;
  title: string;
  dimension: string;
  severity: 'high' | 'medium' | 'low';
  confidence: number;
  count: number;
  files: string[];
  pages: string[];
  message: string;
  impact: string;
  suggestion: string;
  verification: string;
  source: string;
  sourceLevel: 'official-required' | 'official-recommended' | 'project-default' | 'mixed';
  h7Rules: string[];
  occurrences: DesignIssueOccurrence[];
  actionCount?: number;
  actions?: { id: string; findingIds: string[] }[];
  basis?: DesignRecommendation['basis'];
  basisText?: string;
}

export interface DesignRecommendation {
  id: string;
  basis?: { level: DesignIssueGroup['sourceLevel']; detector: string; reference: string; devices: DesignDevice[];
    containers: string[]; observed: string; locations: number };
  priority: 'P0' | 'P1' | 'P2';
  title: string;
  detail: string;
  ruleIds: string[];
  h7Rules: string[];
  affectedPages: string[];
  verification: string;
}

export interface DesignCoverageItem {
  id: string;
  title: string;
  dimension: string;
  status: 'checked' | 'partial' | 'unverified' | 'not-applicable';
  detector: 'static' | 'heuristic' | 'resource' | 'runtime';
  /** Files where the rule's trigger construct was actually present. */
  checkedFiles: number;
  /** Files scanned for this review, whether or not the rule applied. */
  scannedFiles?: number;
  findingCount: number;
  groupCount: number;
  sourceLevel: 'official-required' | 'official-recommended' | 'project-default' | 'mixed';
  h7Rules: string[];
  missing: string[];
  evidence?: { level: DesignEvidenceLevel; conclusion: DesignEvidenceConclusion };
}

export interface DesignVerificationCheck {
  id: string;
  title: string;
  dimension: string;
  h7Rules: string[];
  reason: string;
  method: string;
  status: DesignEvidenceConclusion;
  evidence?: DesignEvidenceEntry;
  evidenceGap?: string;
}

export type DesignRelationship = 'alignment' | 'grouping' | 'density' | 'hierarchy' | 'state' | 'geometry';

/** 整页关系覆盖：设计审阅先说明查了什么、没查什么，不把“没查”写成“通过”。 */
export interface DesignRelationshipCoverageItem {
  relationship: DesignRelationship;
  title: string;
  page: string;
  status: 'checked' | 'partial' | 'not-checked';
  evidence: 'static' | 'device';
  findingCount: number;
}

export interface DesignAuditSummary {
  rawFindingCount?: number;
  actionCount?: number;
  high: number;
  medium: number;
  low: number;
  groups: number;
  checkedRules: number;
  partialRules: number;
  unverifiedRules: number;
  checkedFiles: number;
  verifiedChecks?: number;
  failedChecks?: number;
}

export interface DesignBreakpointCoverageItem {
  id: string;
  label: string;
  usage: string;
  status: 'covered' | 'partial' | 'unchecked';
  page: string;
  evidence: string[];
}

export interface DesignAudit {
  sourceHash: string;
  contractHash?: string;
  rules: string[];
  checkedFiles: number;
  findings: Finding[];
  missing: string[];
  dimensions: { id: string; title: string; status: 'checked' | 'partial' | 'missing'; findingIds: string[]; missing: string[];
    ruleIds?: string[]; groupCount?: number }[];
  groups: DesignIssueGroup[];
  recommendations: DesignRecommendation[];
  coverage: DesignCoverageItem[];
  relationshipCoverage: DesignRelationshipCoverageItem[];
  /** 5 个宽度档 + 3 个高度档的静态覆盖；不代表已逐档运行验证。 */
  breakpointCoverage: DesignBreakpointCoverageItem[];
  verification: DesignVerificationCheck[];
  summary: DesignAuditSummary;
  evidence?: DesignEvidenceFile;
  contract?: DesignContractComparison;
  baseline?: BaselineSummary;
  comparison?: { previous: string; available: false; reason: string } |
    { previous: string; available: true; fresh: number; open: number; absent: number };
}

export interface DesignReviewData {
  schemaVersion: 'quallens.design-review/1.0';
  summary: string;
  reviewOptions: Pick<DesignReviewInput, 'product' | 'devices' | 'pages' | 'includeTests' | 'evidence' | 'contract' | 'contractArtifact'>;
  comparisonEligible: boolean;
  qualityInputs: ScanQualityData['qualityInputs'];
  profile: DesignProfile;
  audit: DesignAudit;
  theme: DesignThemeAnalysis;
  artifactsRoot: string;
  artifacts: ManagedArtifact[];
  html: string;
  markdown: string;
  json: string;
}
