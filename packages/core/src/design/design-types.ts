import type { Finding } from '@quallens/contracts';
import type { ManagedArtifact } from '../artifacts.js';

export type DesignDevice = 'phone' | 'foldable' | 'tablet' | 'pc' | 'wearable' | 'tv';

export interface DesignReviewInput {
  projectRoot: string;
  product?: string;
  devices?: DesignDevice[];
  pages?: string[];
  signal?: AbortSignal;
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
  source: 'route' | 'entry' | 'selected';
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
}

export interface DesignRecommendation {
  id: string;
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
  checkedFiles: number;
  findingCount: number;
  groupCount: number;
  sourceLevel: 'official-required' | 'official-recommended' | 'project-default' | 'mixed';
  h7Rules: string[];
  missing: string[];
}

export interface DesignVerificationCheck {
  id: string;
  title: string;
  dimension: string;
  h7Rules: string[];
  reason: string;
  method: string;
  status: 'unverified';
}

export interface DesignAuditSummary {
  high: number;
  medium: number;
  low: number;
  groups: number;
  checkedRules: number;
  partialRules: number;
  unverifiedRules: number;
  checkedFiles: number;
}

export interface DesignAudit {
  rules: string[];
  checkedFiles: number;
  findings: Finding[];
  missing: string[];
  dimensions: { id: string; title: string; status: 'checked' | 'partial' | 'missing'; findingIds: string[]; missing: string[];
    ruleIds?: string[]; groupCount?: number }[];
  groups: DesignIssueGroup[];
  recommendations: DesignRecommendation[];
  coverage: DesignCoverageItem[];
  verification: DesignVerificationCheck[];
  summary: DesignAuditSummary;
}

export interface DesignReviewData {
  schemaVersion: 'quallens.design-review/1.0';
  summary: string;
  profile: DesignProfile;
  audit: DesignAudit;
  theme: DesignThemeAnalysis;
  artifactsRoot: string;
  artifacts: ManagedArtifact[];
  html: string;
  markdown: string;
  json: string;
}
