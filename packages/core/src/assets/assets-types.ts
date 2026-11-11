import type { Finding } from '@quallens/contracts';

export type PosterPreset = 'appgallery' | 'promo';
export type PosterTheme = 'light' | 'dark' | 'both';
export type PosterDevice = 'phone' | 'tablet' | 'pc';
export type PosterRatio = '1:1' | '4:5' | '9:16' | '16:9' | '3:2';

export interface PosterBrand {
  accent?: string;
  surface?: string;
  text?: string;
  fontFamily?: string;
  logo?: string;
}

export interface PosterInput {
  projectRoot: string;
  preset?: PosterPreset;
  shots?: string[];
  title?: string;
  subtitle?: string;
  cta?: string;
  theme?: PosterTheme;
  devices?: PosterDevice[];
  ratios?: PosterRatio[];
  brand?: PosterBrand;
  locale?: 'zh-CN' | 'en';
  signal?: AbortSignal;
}

export interface PosterShot {
  file: string;
  contentHash: string;
  bytes: number;
  format: string;
  width: number | null;
  height: number | null;
  dataUri: string;
}

export interface PosterSpec {
  schemaVersion: 'quallens.poster-spec/1.0';
  preset: PosterPreset;
  title: string;
  subtitle: string;
  cta: string;
  theme: PosterTheme;
  devices: PosterDevice[];
  ratios: PosterRatio[];
  brand: Required<Omit<PosterBrand, 'logo'>> & { logo?: string };
  logo?: PosterLogo;
  locale: 'zh-CN' | 'en';
  shots: PosterShot[];
}

export interface PosterLogo {
  file: string;
  contentHash: string;
  bytes: number;
  format: 'png' | 'jpeg';
  width: number | null;
  height: number | null;
  dataUri: string;
}

export interface PosterVariant {
  id: string;
  preset: PosterPreset;
  device?: PosterDevice;
  ratio?: PosterRatio;
  theme: 'light' | 'dark';
  width: number;
  height: number;
  fileName: string;
  svg: string;
  html: string;
}

export interface PosterValidation {
  dimensions: 'passed' | 'failed' | 'not-run';
  shotFormat: 'passed' | 'failed' | 'not-run';
  textLength: 'passed' | 'failed' | 'not-run';
  variants: number;
  missing: string[];
}

export interface AssetsData {
  schemaVersion: 'quallens.assets/1.0';
  summary: string;
  spec: PosterSpec;
  variants: PosterVariant[];
  validation: PosterValidation;
  findings: Finding[];
  html: string;
  markdown: string;
  json: string;
  manifest: string;
}
