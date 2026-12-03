import type { Evidence, Finding, ProviderConfig, TextSnapshot } from '@quallens/contracts';
import type { QualityInputFile } from '../quality-inputs.js';

export const APPGALLERY_DIMENSIONS = {
  value: '应用价值', homogeneity: '同质化', 'user-rights': '用户权益',
  'app-info': '应用信息', privacy: '隐私合规', release: '发布流程', assets: '素材'
} as const;
export type AppGalleryDimension = keyof typeof APPGALLERY_DIMENSIONS;
export type AppGalleryDetector = 'static' | 'heuristic' | 'metadata' | 'manual' | 'ai';
export interface AppGalleryRule {
  id: string; title: string; titleEn: string; dimension: AppGalleryDimension; clause: string;
  detector: AppGalleryDetector; aiEligible: boolean; applicability: string; checks: string[];
  severity: 'high' | 'medium' | 'low'; blocking: boolean; inputs: string[];
  source: { slug: string; url: string; section: string; acquiredAt: string; textHash: string };
  evidenceBoundary: string; suggestion: string; suggestionEn: string;
}
export interface AppGalleryCheck {
  ruleId: string; checkId: string; label: string; detector: AppGalleryDetector;
  applicability: 'applicable' | 'not-applicable' | 'unknown';
  status: 'checked' | 'partial' | 'missing' | 'skipped' | 'failed';
  risk: boolean; evidenceRefs: string[]; missing: string[];
  outcome?: 'compliant' | 'non-compliant' | 'missing';
  certainty?: 'confirmed' | 'candidate' | 'unverified';
  reason?: string; suggestion?: string;
  verdict?: AppGalleryVerdict; severity?: 'high' | 'medium' | 'low'; confidence?: number;
  impact?: string; verification?: string; sourceClause?: string; requiredEvidence?: string[];
}
export type AppGalleryVerdict = 'pass' | 'fail' | 'candidate' | 'manual' | 'material-gap' | 'not-applicable' | 'unsupported';
/** 匹配结论仅适用于 reason 描述的本地校验点，不能扩展为整条规则或市场审核通过。 */
export interface AppGalleryResultItem {
  ruleId: string; checkId: string; title: string; dimension: AppGalleryDimension; detector: AppGalleryDetector;
  certainty: 'confirmed' | 'candidate' | 'unverified'; reason: string; suggestion: string;
  evidenceRefs: string[]; findingIds: string[]; sourceUrl: string; evidenceBoundary: string;
  verdict?: AppGalleryVerdict; severity?: 'high' | 'medium' | 'low'; confidence?: number;
  impact?: string; verification?: string; sourceClause?: string; requiredEvidence?: string[];
}
export interface AppGalleryModelTransport {
  identity: { provider: string; endpoint: string; model: string; configuration?: ProviderConfig; configRevision?: number;
    /** false 表示当前模型不接受图片输入；缺省按支持处理。 */
    images?: boolean };
  complete(messages: { role: 'system' | 'user'; content: string;
    images?: { mediaType: 'image/png' | 'image/jpeg' | 'image/webp'; base64: string; name?: string }[] }[],
  signal: AbortSignal): Promise<string>;
}
export interface AppGalleryAnalysisInput {
  files: TextSnapshot[]; targetApi?: number; compatibleApi?: number; product?: string;
  metadata?: Record<string, unknown>; portfolio?: Record<string, unknown>; privacyPolicy?: string;
  screenshots?: { file: string; contentHash: string; bytes: number; format: string; width: number | null; height: number | null;
    /** 仅在启用模型复核时读取；不进入报告、证据或日志。 */ base64?: string }[];
  icons?: { app?: AppGalleryIcon; submission?: AppGalleryIcon; recent: AppGalleryIcon[] };
  permissionDefinitions?: unknown; permissionHash?: string; referenceDate?: string;
  modelPolicy?: 'none' | 'optional' | 'required'; modelTransport?: AppGalleryModelTransport;
  officialAnalyzer?: AppAnalyzerImport;
  userContext?: { memory?: string; rules?: string };
  scanScope?: AppGalleryScanScope; artifact?: AppGalleryArtifact;
  limits?: { maxFiles?: number; maxBytes?: number; maxFindings?: number; maxScreenshots?: number };
  signal?: AbortSignal;
}
export interface AppGalleryIcon { file: string; contentHash: string; format: string }
export interface AppAnalyzerImportedCheck {
  checkId: string;
  sourceCheckId?: string;
  title: string;
  category: 'quality' | 'privacy' | 'ecosystem';
  status: 'pass' | 'fail' | 'warn' | 'unknown';
  severity: 'high' | 'medium' | 'low';
  message?: string;
  suggestion?: string;
  evidenceRefs: string[];
  localRuleIds: string[];
  mapped: boolean;
  /** 已由本地规则覆盖时不重复生成结果，仅保留 provenance。 */
  dedupedWith: string[];
}
export interface AppAnalyzerImport {
  schemaVersion: 'quallens.appanalyzer-import/1.0';
  status: 'completed' | 'incomplete' | 'unsupported';
  report: { path: string; contentHash: string; bytes: number; schema: string; generatedAt?: string };
  checks: AppAnalyzerImportedCheck[];
  findings: Finding[];
  summary: { total: number; pass: number; fail: number; warn: number; unknown: number; mapped: number; deduped: number };
  missing: string[];
  evidenceBoundary: string;
}
export interface AppGalleryScanScope {
  product?: string; modules: string[]; files: number; bytes: number;
  excludedModules: { path: string; reason: string }[]; artifact?: string; truncated: boolean;
}
export interface AppGalleryArtifact {
  file: string; contentHash: string; bytes: number; module: Record<string, unknown>;
  packInfo?: Record<string, unknown>; entries: string[];
}
export interface AppGalleryCheckInput extends Omit<AppGalleryAnalysisInput, 'files' | 'metadata' | 'portfolio' | 'screenshots' | 'artifact'> {
  projectRoot: string; metadata?: string; portfolio?: string; screenshots?: string[];
  configurationFiles?: Record<string, string>;
  artifact?: string; includeDevelopmentModules?: boolean;
  /** 工程内 AppAnalyzer 报告相对路径；只读导入，不重新运行官方检查。 */
  appanalyzer?: string;
}
export interface AppGalleryFeatureInventory {
  pages: number; pageFiles: string[]; rootComponents: string[]; dependencies: string[]; importedKits: string[]; sensitiveApis: string[];
  webOnly: boolean | null; singlePage: boolean | null;
  [name: string]: unknown;
  featureEvidence: Record<string, { state: 'present' | 'absent' | 'unknown'; evidenceRefs: string[]; missing: string[] }>;
}
export interface AppGalleryAssessment {
  ruleId: string; checkId: string; verdict: 'pass' | 'risk' | 'insufficient';
  confidence: number; reason: string; suggestion?: string; evidenceRefs: string[];
}
export interface AppGalleryData {
  schemaVersion: 'quallens.appgallery/1.0'; status: 'completed' | 'incomplete' | 'cancelled';
  disclaimer: string; features: AppGalleryFeatureInventory; checks: AppGalleryCheck[];
  dimensions: { id: AppGalleryDimension; title: string; status: 'checked' | 'partial' | 'missing' | 'skipped';
    risk: boolean; findingIds: string[]; checkedInputs: string[]; missing: string[]; metrics: Record<string, unknown> }[];
  findings: Finding[]; evidence: Evidence[]; missing: string[]; scanGaps?: string[];
  results: { compliant: AppGalleryResultItem[]; nonCompliant: AppGalleryResultItem[]; missing: AppGalleryResultItem[] };
  review?: {
    state: 'clear' | 'needs-fix' | 'needs-review' | 'needs-evidence';
    groups: {
      fix: AppGalleryResultItem[]; candidate: AppGalleryResultItem[]; manual: AppGalleryResultItem[];
      materialGap: AppGalleryResultItem[]; pass: AppGalleryResultItem[]; notApplicable: AppGalleryResultItem[];
      unsupported: AppGalleryResultItem[];
    };
  };
  scanScope?: AppGalleryScanScope;
  officialAnalyzer?: AppAnalyzerImport;
  capabilities?: { ruleId: string; title: string; dimension: AppGalleryDimension; status: string; checks: string[] }[];
  analysisBasis: 'project-evidence';
  ai: { status: 'disabled' | 'unavailable' | 'completed' | 'partial' | 'invalid' | 'failed' | 'timeout' | 'cancelled';
    assessments: AppGalleryAssessment[]; requested: string[]; model?: AppGalleryModelTransport['identity'];
    vision?: { status: 'skipped' | 'completed' | 'partial' | 'failed' | 'unavailable'; reviewed: number; findings: number } };
  summary: { high: number; medium: number; low: number; manual: number; blockers: number; gaps: number;
    compliant: number; nonCompliant: number; missing: number; triggeredRules: number;
    confirmed?: number; candidates?: number; materialGaps?: number; passed?: number; scanGaps?: number;
    officialImported?: number; officialDeduped?: number };
  parserVersion?: string;
  qualityInputs?: { files: QualityInputFile[] };
  inputs?: { path: string; contentHash: string; bytes: number; origin?: string; kind?: string }[];
}
