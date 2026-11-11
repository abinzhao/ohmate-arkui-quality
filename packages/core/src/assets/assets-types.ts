import type { Finding } from '@quallens/contracts';
import type { ManagedArtifact } from '../artifacts.js';

export type PosterPreset = 'appgallery' | 'promo' | 'brand';
export type PosterTheme = 'light' | 'dark' | 'both';
export type PosterDevice = 'phone' | 'tablet' | 'pc';
export type PosterRatio = '1:1' | '4:5' | '9:16' | '16:9' | '3:2';
export type PosterAssetKind = 'poster' | 'icon' | 'feature-graphic' | 'startup' | 'store-cover';

export interface PosterBrand {
  accent?: string;
  surface?: string;
  text?: string;
  fontFamily?: string;
  logo?: string;
  logoLight?: string;
  logoDark?: string;
}

export interface PosterInput {
  projectRoot: string;
  preset?: PosterPreset;
  shots?: string[];
  title?: string;
  subtitle?: string;
  cta?: string;
  annotations?: string[];
  fontScale?: number;
  theme?: PosterTheme;
  devices?: PosterDevice[];
  ratios?: PosterRatio[];
  brand?: PosterBrand;
  locale?: 'zh-CN' | 'en';
  /** false 只做规格校验，不落受管产物。 */
  persistArtifacts?: boolean;
  signal?: AbortSignal;
}

export interface PosterShot {
  file: string;
  contentHash: string;
  bytes: number;
  format: string;
  width: number | null;
  height: number | null;
  dataUri?: string;
}

export interface PosterSpec {
  schemaVersion: 'quallens.poster-spec/1.0';
  preset: PosterPreset;
  title: string;
  subtitle: string;
  cta: string;
  annotations: string[];
  fontScale: number;
  theme: PosterTheme;
  devices: PosterDevice[];
  ratios: PosterRatio[];
  brand: Required<Pick<PosterBrand, 'accent' | 'surface' | 'text' | 'fontFamily'>> &
    Pick<PosterBrand, 'logo' | 'logoLight' | 'logoDark'>;
  logo?: PosterLogo;
  logoLight?: PosterLogo;
  logoDark?: PosterLogo;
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
  dataUri?: string;
}

export interface PosterVariant {
  id: string;
  preset: PosterPreset;
  kind: PosterAssetKind;
  device?: PosterDevice;
  ratio?: PosterRatio;
  theme: 'light' | 'dark';
  locale: 'zh-CN' | 'en';
  width: number;
  height: number;
  fileName: string;
  artifact?: ManagedArtifact;
  htmlArtifact?: ManagedArtifact;
}

export interface PosterValidation {
  dimensions: 'passed' | 'failed' | 'not-run';
  shotFormat: 'passed' | 'failed' | 'not-run';
  textLength: 'passed' | 'failed' | 'not-run';
  variants: number;
  missing: string[];
}

export interface AssetsData {
  schemaVersion: 'quallens.assets/1.1';
  summary: string;
  spec: PosterSpec;
  variants: PosterVariant[];
  artifactsRoot: string;
  artifacts: ManagedArtifact[];
  validation: PosterValidation;
  findings: Finding[];
  html: string;
  markdown: string;
  json: string;
  manifest: string;
}
