import type { ManagedArtifact } from '../artifacts.js';

export type UiDesignPalette = 'sea-blue' | 'teal' | 'amber' | 'coral' | 'jade' | 'custom';
export type UiDesignTheme = 'system' | 'light' | 'dark';
export type UiDesignStyle = 'native' | 'spatial' | 'professional' | 'immersive';
export type UiDesignDevice = 'phone' | 'tablet' | 'desktop';
export type UiDesignPageType = 'home' | 'list' | 'detail' | 'form' | 'dashboard' | 'settings' | 'onboarding';
export type UiDesignLocale = 'zh-CN' | 'en';

export interface UiDesignOptions {
  palette: UiDesignPalette;
  accent?: string;
  theme: UiDesignTheme;
  style: UiDesignStyle;
  device: UiDesignDevice;
  pageType: UiDesignPageType | 'auto';
  locale: UiDesignLocale;
}

export interface UiDesignAction {
  label: string;
  kind?: 'primary' | 'secondary' | 'quiet';
  icon?: 'plus' | 'filter' | 'search' | 'more' | 'arrow' | 'bell' | 'check';
}

export interface UiDesignItem {
  title: string;
  description?: string;
  value?: string;
  status?: string;
  meta?: string;
  badge?: string;
}

export type UiDesignSectionType = 'metrics' | 'cards' | 'list' | 'timeline' | 'form' | 'notice' | 'empty';

export interface UiDesignSection {
  type: UiDesignSectionType;
  title?: string;
  description?: string;
  items?: UiDesignItem[];
  actions?: UiDesignAction[];
}

export interface UiDesignField {
  label: string;
  placeholder?: string;
  value?: string;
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
}

export interface UiDesignInput {
  projectRoot: string;
  spec: UiDesignSpec;
  options: UiDesignOptions;
  parentDesignId?: string;
  signal?: AbortSignal;
}

export interface UiDesignData {
  schemaVersion: 'quallens.ui-design/1.0';
  designId: string;
  version: number;
  parentDesignId?: string;
  title: string;
  summary: string;
  spec: UiDesignSpec;
  options: UiDesignOptions;
  tokens: UiDesignTokens;
  assumptions: string[];
  html: string;
  markdown: string;
  json: string;
  artifactsRoot: string;
  artifacts: ManagedArtifact[];
}

export interface UiDesignBriefAssessment {
  complete: boolean;
  missing: ('target' | 'pageType' | 'task' | 'content')[];
  guidance: string;
}
