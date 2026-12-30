export { scan, RULE_VERSION, SCAN_AST_SEMANTICS, type ScanInput } from './scan.js';
export { buildCrossFileIndex, analyzeCrossFile, type CrossFileIndex, type CrossFileExport, type CrossFileStateConsumer } from './cross-file.js';
export { ScanCache, SCAN_CACHE_MAX_BYTES, SCAN_CACHE_MAX_ENTRIES, type CachedFileAnalysis, type ScanCacheLoad } from './scan-cache.js';
export { planScanBatches, mergeScanRuns, scanBatched, CrossFileBatchCoverage, type ScanBatchLimits, type ScanBatchMeta } from './scan-batch.js';
export { verifyFix, fixPlanHash, type FixVerificationInput, type FixVerificationReceipt, type FindingRef } from './fix-verification.js';
export { qualityRuleSource, qualityRuleSources, type QualityRuleSource } from './quality-rule-sources.js';
export { qualityRuleConfidence, qualityRuleSeverity, type QualityRuleSeverity } from './quality-rule-severity.js';
export { mergeOfficialFindings, type OfficialMergeResult, type OfficialMergeSummary } from './quality-merge.js';
export { projectContext, discoverFiles, withinRoot, requireKnownProduct, requireProductScanSelection, type ProjectContext } from './context.js';
export { parseApiVersion, parseApiLevel, formatApiLevel, compareApiLevels, meetsApi, parseCompatSdkVersion,
  compareCompatSdkVersions, type ApiVersionInfo } from './api-version.js';
export { resolveQualityScope, selectModulePaths, type ModuleScope, type ModuleScopeModule, type ModuleScopeMode,
  type ModuleScopeOptions, type ExcludedModule, type UnresolvedDependency, type ModuleDependencyEdge } from './module-scope.js';
export { sarif, markdownReport, htmlReport, reportSummary, escapeHtml, type ReportSummary } from './reports.js';
export { SymbolCache, normalizeSymbolResult, resolveSymbolFile, symbolKindName,
  type SymbolCall, type SymbolLocation, type SymbolNode, type SymbolNormalized, type SymbolPosition,
  type SymbolRange } from './symbols/index.js';
export { docs, renderDocsHtml, renderDocsMarkdown, renderDocsJson, renderDocsSite, renderDocsOutputs, exampleStruct, DOCS_MANIFEST_SCHEMA,
  type DocsData, type DocsInput, type PublicSymbol, type ArkExample } from './docs.js';
export { declaredPageProfile } from './docs-project.js';
export { executeTask } from './tasks.js';
export { preflight, type PreflightInput, type PreflightData, type PreflightSection } from './preflight.js';
export { appGallery, analyzeAppGallery, appGalleryBlockers, verifyAppGalleryInputs } from './appgallery/appgallery.js';
export { APPANALYZER_CHECK_CATALOG, importAppAnalyzerReport, mergeAppAnalyzer, appAnalyzerDimension } from './appgallery/appgallery-appanalyzer.js';
export { appGalleryMarkdown, appGalleryChecklist } from './appgallery/appgallery-reports.js';
export { appGalleryNotes } from './appgallery/appgallery-notes.js';
export { appGalleryConfiguration } from './appgallery/appgallery-config.js';
export { APPGALLERY_RULES, APPGALLERY_RULE_VERSION, appGalleryRule, queryAppGalleryRules } from './appgallery/appgallery-rules.js';
export { appGalleryPath, appGalleryImageHeader, previewAppGalleryImages } from './appgallery/appgallery-reader.js';
export type { AppGalleryCheckInput, AppGalleryAnalysisInput, AppGalleryData, AppGalleryModelTransport,
  AppAnalyzerImport, AppAnalyzerImportedCheck } from './appgallery/appgallery-types.js';
export { designReview, DESIGN_GEOMETRY_EXCEPTIONS, DESIGN_RULES, DESIGN_RULE_VERSION, DESIGN_STYLE_BASELINE, DESIGN_VERIFICATION_MATRIX } from './design/design.js';
export { previewNativeComponent, stageNativeComponent, type NativeComponentInput, type NativeComponentTemplate } from './design/native-component.js';
export { analyzeLayoutDump, parseLayoutJson, isTrustedDeviceCapture, mergeDesignEvidence, mergeScreenEvidence,
  type DesignLayoutAnalysis, type DesignLayoutIssue, type DesignLayoutInsets, type DesignScreenEvidence,
  readDesignEvidence, writeDesignEvidence,
  DESIGN_EVIDENCE_RELATIVE_PATH } from './design/device.js';
export type { DesignReviewInput, DesignDevice, DesignReviewData, DesignProfile, DesignAudit, DesignThemeAnalysis,
  DesignStyleBaseline, DesignThemeRole, DesignIssueGroup, DesignIssueOccurrence, DesignRecommendation, DesignCoverageItem,
  DesignVerificationCheck, DesignAuditSummary, DesignEvidenceEntry, DesignEvidenceFile, DesignEvidenceLevel,
  DesignEvidenceConclusion, DesignContract, DesignContractComparison } from './design/design-types.js';
export { isTestPath } from './test-files.js';
export { QUALITY_EXCLUDE_SCHEMA, normalizeExcludePath, normalizeExcludeGlob, globToRegExp, readQualityExclude, isExcludedPath, qualityExcludeMatch, qualityExcludeSummary, type QualityExcludeConfig, type QualityExcludeLoad, type QualityExcludeMatch, type QualityExcludeSummary } from './quality-exclude.js';
export { uiDesign, readUiDesignRevision, assessUiDesignBrief, normalizeUiDesignSpec, normalizeUiDesignDocument, renderUiDesignHtml,
  renderUiDesignDocHtml, renderUiDesignMarkdown, uiDesignTokens, validateUiDesignOptions, assessUiDesignCompliance } from './ui-design/ui-design.js';
export { explicitSinglePageRequest } from './ui-design/brief.js';
export type { UiDesignInput, UiDesignData, UiDesignSpec, UiDesignOptions, UiDesignBriefAssessment, UiDesignPalette,
  UiDesignTheme, UiDesignStyle, UiDesignDevice, UiDesignPageType, UiDesignLocale, UiDesignScope, UiDesignDocumentSpec,
  UiDesignPageSpec, UiDesignFlowStep, UiDesignComplianceItem, UiDesignComplianceStatus } from './ui-design/types.js';
export { HARMONY_DESIGN_SYSTEM, harmonyDevice, harmonyPagePattern, harmonyCheck } from './design-system/index.js';
export type { HarmonyDevice, HarmonyPageType, HarmonyDesignSystem, HarmonyDesignCheck, HarmonyPagePattern } from './design-system/index.js';
export { assets } from './assets/assets.js';
export { rasterizeSvg, svgSize } from './assets/raster.js';
export { renderPoster, layoutFor, contrastRatio, CANVAS, MIN_PIXELS } from './assets/poster-render.js';
export type { PosterInput, PosterTheme, PosterDevice, PosterAssetKind,
  PosterSpec, PosterLogo, PosterVariant, PosterValidation, AssetsData } from './assets/assets-types.js';
export { writeManagedArtifacts, readManagedArtifact, copyManagedArtifact,
  type ManagedArtifact, type ManagedArtifactInput, type ManagedArtifactRole, type ManagedArtifactSet } from './artifacts.js';
export { projectTaskReport, attachTaskReport, attachTaskSpec, finalizeTask, projectCoverageReport, createTaskSpec, taskSpecHash,
  type CoverageReportInput, type TaskSpecInput } from './task-spec.js';
export { parseHstackOutput, hstackSymbols, type HstackRestoration } from './crash-release.js';
export { buildReportTimeline } from './report-timeline.js';
export { govern, analyzeGovernance, governanceOperations, governanceTitles,
  type GovernInput, type GovernanceAnalysisInput, type GovernanceResult, type GovernanceOperation } from './governance/index.js';
export { analyzeSkillReview, type SkillReviewResult } from './skill-review.js';
export { deep, deepOperations, analyzeSourceMap, analyzeFreeze, analyzeFd, analyzeHeap, analyzeTrace, analyzeNativeMem,
  type DeepInput, type DeepData, type DeepOperation, type AnalysisSection } from './deep/index.js';
export type { NativeMemAnalysis, NativeMemEntry, NativeMemCategory, NativeMemComparison } from './deep/native-mem.js';
export { analysisInputName, AnalysisInputs } from './deep/input.js';
export { KnowledgeIndex, type KnowledgeHit, type KnowledgeAccess } from './knowledge.js';
export { LazyKnowledgeIndex } from './lazy-knowledge.js';
export { SKILL_CATALOG, SKILL_SOURCE_REVISION, COMMUNITY_SKILL_REVIEW, SKILL_PROVENANCE, skillById, type SkillCatalogEntry, type SkillCapability,
  type SkillCategory, type SkillTier } from './skill-catalog.js';
export { buildKnowledgeSearch, packKnowledgeSearch, openColumnarSearch, validateColumnarSearch, COLUMNAR_ENCODING,
  RecordPostings, ColumnarPostings, type PostingLookup, type ColumnarKnowledgeSearch } from './knowledge-search.js';
export { testGuidance, testGuidanceSources, type TestGuidanceItem, type TestGuidanceSource } from './test-guidance.js';
export { faultRuleLibrary, loadFaultRuleLibrary, queryFaultRules, searchFaultRules, renderFaultRulesMarkdown, FAULT_RULE_SCHEMA, FAULT_RULE_VERSION,
  type FaultRule, type FaultRuleLibrary } from './fault-rules.js';
export { analyzeDiagnostics } from './diagnostics.js';
export { verifyData, verifyMarkdown, type VerifyInput } from './verify.js';
export { parseFreeze, type FreezeFacts } from './freeze.js';
export { evaluateOutcomes, auditDataset, truthHash, validateEvaluationCases, evaluateAcceptance, acceptanceProtocolHash, outcomeFromRun, evidencedCrashPattern,
  type EvaluationCase, type EvaluationDataset, type EvaluationOutcome, type AcceptanceSuite, type AcceptanceOutcomes,
  type ReviewedExtraction } from './evaluation.js';
export { buildPolicy, transformKitModule, DEBUG_KIT_PACKAGE, type BuildPolicy } from './build-policy.js';
export { redact, redactSecrets, SENSITIVE_FIELD, SENSITIVE_FIELD_PATTERN } from './crash.js';
export { integrationPlan, integrationPlanHash, integrationPath, integrationBytes, PLAN_BYTES, readIntegrationFile,
  type IntegrationPlan, type IntegrationFile } from './integration.js';
export { discoverParser, type ArkParser } from './parser.js';
export { studioRoots, firstStudioRoot, executableSuffix } from './studio.js';
export { qualityTaskContext } from './quality-task-input.js';
export { readScanBuildInputs, matchScanBuildSdk, type ScanBuildInputs } from './quality-build-cache.js';
export { readZipEntries } from './crash-import.js';
export { decodeCrashBytes, MAX_CRASH_ARCHIVE_BYTES, MAX_LOG_BYTES } from './crash-import.js';
export { compareCrash, prepareCrashComparison, CRASH_COMPARISON_RULES_HASH, CRASH_COMPARISON_TIMEOUT_MS,
  type CrashComparisonOptions } from './crash-comparison.js';
export { triageCrash, type CrashTriage, type CrashTriageCandidate, type CrashTriageType, type CrashRoute } from './crash-triage.js';
export { crash, importCrash, PATTERNS, matchPatterns, validateLocalEndpoint, crashModelSchema,
  type CrashData, type CrashFacts, type CrashInput, type CrashModelTransport,
  type CrashSymbolsInput, type CrashSymbolsResult, type ErrorCodeChain, type FreezeLink } from './crash.js';
export { verifyBuildIdentity, type BuildIdentityManifest, type BuildIdentityResult } from './build-identity.js';

export { qualityGate, qualityJunit, type QualityGatePolicy } from './quality-gate.js';

export { trendReport, TREND_LIMIT_MAX, TREND_BOUNDARY, type TrendReport, type TrendRule } from './trend.js';

export { BASELINE_SCHEMA, BASELINE_RELATIVE_PATH, BASELINE_MAX_BYTES, BASELINE_MAX_ENTRIES, baselineKey, baselineFile,
  readBaseline, applyBaseline, buildBaseline, writeBaseline,
  type BaselineApplication, type BuildBaselineOptions, type ReadBaselineResult } from './baseline.js';
export { archiveScan, archiveReport, listArchivedReports, readArchivedReport, compareArchivedScan,
  compareArchivedReport, reportComparisonKey } from './report-archive.js';

export { testSourceBindings } from './test-source-bindings.js';
