import type { ManagedArtifact } from '../artifacts.js';
import type { HarmonyDevice, HarmonyLocale, HarmonyPageType, HarmonyStyle, HarmonyTheme } from '../design-system/index.js';
import type { DesignContract } from '../design/design-types.js';

export type UiDesignPalette = 'harmony' | 'sea-blue' | 'teal' | 'amber' | 'coral' | 'jade' | 'custom' | 'project';
export type UiDesignTheme = HarmonyTheme;
export type UiDesignStyle = HarmonyStyle;
export type UiDesignDevice = HarmonyDevice;
export type UiDesignPageType = HarmonyPageType;
export type UiDesignLocale = HarmonyLocale;
export type UiDesignScope = 'auto' | 'single' | 'suite';

export interface UiDesignOptions {
  palette: UiDesignPalette;
  accent?: string;
  theme: UiDesignTheme;
  style: UiDesignStyle;
  devices: UiDesignDevice[];
  scope: UiDesignScope;
  pageType: UiDesignPageType | 'auto';
  locale: UiDesignLocale;
  /** @deprecated use devices; kept so existing callers can still read the first device. */
  device?: UiDesignDevice;
}

export interface UiDesignAction {
  label: string;
  kind?: 'primary' | 'secondary' | 'quiet';
  icon?: 'plus' | 'filter' | 'search' | 'more' | 'arrow' | 'bell' | 'check';
  intent?: 'navigate' | 'back' | 'submit' | 'open-modal' | 'feedback';
  targetPageId?: string;
  feedback?: string;
}

export interface UiDesignItem {
  title: string;
  description?: string;
  value?: string;
  status?: string;
  meta?: string;
  badge?: string;
  targetPageId?: string;
  toggle?: boolean;
}

export type UiDesignSectionType = 'metrics' | 'cards' | 'list' | 'timeline' | 'form' | 'notice' | 'empty';

export interface UiDesignSection {
  type: UiDesignSectionType;
  title?: string;
  description?: string;
  items?: UiDesignItem[];
  fields?: UiDesignField[];
  actions?: UiDesignAction[];
}

export interface UiDesignField {
  label: string;
  placeholder?: string;
  value?: string;
  type?: 'text' | 'tel' | 'email' | 'password' | 'number';
  required?: boolean;
  minLength?: number;
  errorMessage?: string;
}

export interface UiDesignModal {
  title: string;
  description?: string;
  fields?: UiDesignField[];
  actions?: UiDesignAction[];
}

export interface UiDesignNavigation {
  title?: string;
  back?: boolean;
  actions?: UiDesignAction[];
  tabs?: UiDesignAction[];
}

export interface UiDesignHero {
  eyebrow?: string;
  title: string;
  description?: string;
  badge?: string;
  actions?: UiDesignAction[];
}

export interface UiDesignSpec {
  title: string;
  subtitle?: string;
  eyebrow?: string;
  pageType: UiDesignPageType;
  navigation?: UiDesignNavigation;
  hero?: UiDesignHero;
  sections: UiDesignSection[];
  primaryAction?: UiDesignAction;
  secondaryAction?: UiDesignAction;
  assumptions?: string[];
  modal?: UiDesignModal;
}

export interface UiDesignPageSpec extends UiDesignSpec {
  id: string;
  primaryTask?: string;
  states?: string[];
  componentHints?: string[];
}

export interface UiDesignFlowStep {
  from: string;
  to: string;
  trigger: string;
}

export interface UiDesignDocumentSpec {
  title: string;
  summary?: string;
  targetUsers?: string;
  coreTasks?: string[];
  constraints?: string[];
  pages: UiDesignPageSpec[];
  flow?: UiDesignFlowStep[];
  assumptions?: string[];
}

export interface UiDesignTokens {
  accent: string;
  accentStrong: string;
  accentSoft: string;
  background: string;
  surface: string;
  surfaceRaised: string;
  text: string;
  muted: string;
  line: string;
  success: string;
  warning: string;
  danger: string;
  onAccent: string;
}

export type UiDesignComplianceStatus = 'covered' | 'gap' | 'needs-device-verification' | 'not-applicable';

export interface UiDesignComplianceItem {
  id: string;
  title: string;
  dimension: string;
  status: UiDesignComplianceStatus;
  h7Rules: string[];
  evidence: string;
  suggestion?: string;
}

export interface UiDesignBriefAssessment {
  complete: boolean;
  mode: 'template' | 'freeform';
  missing: ('product' | 'target' | 'devices' | 'pageType' | 'task' | 'content' | 'pages' | 'style' | 'constraints')[];
  guidance: string;
  template: string;
  inferredScope: 'single' | 'suite';
}

export interface UiDesignInput {
  projectRoot: string;
  spec?: UiDesignSpec | UiDesignPageSpec;
  document?: UiDesignDocumentSpec;
  options: UiDesignOptions;
  parentDesignId?: string;
  /** Revise only this parent page. The input must supply its replacement as a single spec. */
  targetPageId?: string;
  /** 可选的设备证据 JSON（工程内相对路径），按合同指纹绑定后更新设备验证项。 */
  evidence?: string;
  signal?: AbortSignal;
}

export interface UiDesignData {
  previousPreview?: Pick<ManagedArtifact, 'path' | 'contentHash' | 'bytes'>;
  schemaVersion: 'quallens.ui-design/1.0';
  designId: string;
  version: number;
  parentDesignId?: string;
  title: string;
  summary: string;
  /** First page, retained for existing callers and old artifacts. */
  spec: UiDesignSpec;
  document: UiDesignDocumentSpec;
  pages: UiDesignPageSpec[];
  options: UiDesignOptions;
  tokens: UiDesignTokens;
  assumptions: string[];
  compliance: UiDesignComplianceItem[];
  /** Same contract shape that `design preview --contract` re-checks against the implementation. */
  contract: DesignContract;
  /** 归一化设计合同的稳定指纹；与 design-review 的 contractHash 同源。 */
  contractHash: string;
  html: string;
  markdown: string;
  docHtml: string;
  json: string;
  artifactsRoot: string;
  artifacts: ManagedArtifact[];
}
