import type { Finding } from '@quallens/contracts';
import type { ManagedArtifact } from '../artifacts.js';

/** 只保留按设备出图的宣传海报；品牌 kit、比例海报和商店截图模板已移除。 */
export type PosterTheme = 'light' | 'dark' | 'both';
export type PosterDevice = 'phone' | 'tablet' | 'pc';
export type PosterAssetKind = 'poster';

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
  /** 每个元素是一页功能截图，顺序即海报叙事顺序；每设备 3–10 页。 */
  shots?: string[];
  /** 与 shots 一一对应的深色截图；缺省时用同页浅色截图。 */
  darkShots?: string[];
  title?: string;
  subtitle?: string;
  cta?: string;
  annotations?: string[];
  fontScale?: number;
  theme?: PosterTheme;
  devices?: PosterDevice[];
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
  page: number;
  theme: 'light' | 'dark';
  dataUri?: string;
}

export interface PosterSpec {
  schemaVersion: 'quallens.poster-spec/2.0';
  title: string;
  subtitle: string;
  cta: string;
  annotations: string[];
  fontScale: number;
  theme: PosterTheme;
  devices: PosterDevice[];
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
  kind: PosterAssetKind;
  device: PosterDevice;
  /** 一页一张海报，page 从 1 开始。 */
  page: number;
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
  /** 文案区与设备簇不相交。 */
  layout: 'passed' | 'failed' | 'not-run';
  /** 文案与背景对比度达到 4.5:1。 */
  contrast: 'passed' | 'failed' | 'not-run';
  variants: number;
  /** 每种设备的成组张数；商店要求 3–10。 */
  perDevice: Record<PosterDevice, number>;
  /** 不同截图的页数；深浅主题的同一页不累计。 */
  screenshotCoverage: { current: number; minimum: number; remaining: number };
  missing: string[];
}

export interface AssetsData {
  schemaVersion: 'quallens.assets/2.0';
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
  /** 逐设备上传清单。 */
  checklist: string;
}
