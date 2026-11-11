import type { Finding } from '@quallens/contracts';
import type { ManagedArtifact } from '../artifacts.js';

export type DesignMode = 'audit' | 'brief' | 'generate';
export type DesignDevice = 'phone' | 'foldable' | 'tablet' | 'pc' | 'wearable' | 'tv';

export interface DesignBrand {
  accent?: string;
  surface?: string;
  text?: string;
  fontFamily?: string;
}

export interface DesignInput {
  projectRoot: string;
  mode?: DesignMode;
  product?: string;
  brief?: string;
  targetUsers?: string;
  devices?: DesignDevice[];
  brand?: DesignBrand;
  pages?: string[];
  locale?: 'zh-CN' | 'en';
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

export interface DesignContract {
  schemaVersion: 'quallens.design-contract/1.0';
  product: string;
  targetUsers: string;
  coreTasks: string[];
  principles: string[];
  devices: DesignDevice[];
  pages: DesignPage[];
  componentStrategy: string[];
  visualSystem: DesignTokenSet;
  styleBaseline: DesignStyleBaseline;
  states: string[];
  rules: string[];
  evidenceBoundary: string;
}

export interface DesignStyleBaseline {
  version: string;
  spacingScale: readonly number[];
  typeScale: readonly number[];
  motionDurations: readonly number[];
  breakpoints: { compact: number; medium: number; expanded: number };
  minimumTouchTargetVp: number;
  semanticColorRoles: readonly string[];
  hdsComponents: readonly string[];
}

export interface DesignAudit {
  rules: string[];
  checkedFiles: number;
  findings: Finding[];
  missing: string[];
  dimensions: { id: string; title: string; status: 'checked' | 'partial' | 'missing'; findingIds: string[]; missing: string[] }[];
}

export interface DesignData {
  schemaVersion: 'quallens.design/1.0';
  mode: DesignMode;
  summary: string;
  profile: DesignProfile;
  contract: DesignContract;
  audit: DesignAudit;
  artifactsRoot: string;
  artifacts: ManagedArtifact[];
  codeFiles: DesignCodeFile[];
  codeStatus: 'parse-passed' | 'parse-failed' | 'unsupported';
  handoff: DesignHandoff;
  html: string;
  markdown: string;
  json: string;
  svg: string;
}

export interface DesignHandoff {
  schemaVersion: 'quallens.design-handoff/1.0';
  pages: {
    id: string;
    title: string;
    route: string;
    components: string[];
    states: string[];
    tokenMap: Record<string, string>;
  }[];
  states: string[];
  tokens: Record<string, string>;
  codeFiles: DesignCodeFile[];
}

export interface DesignCodeFile {
  pageId: string;
  fileName: string;
  artifactId?: string;
  parseStatus: 'passed' | 'failed';
}
