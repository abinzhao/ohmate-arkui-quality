export { scan, RULE_VERSION, type ScanInput } from './scan.js';
export { projectContext, discoverFiles, withinRoot, type ProjectContext } from './context.js';
export { sarif, markdownReport, escapeHtml } from './reports.js';
export { docs, renderDocsHtml, renderDocsMarkdown, type DocsData, type DocsInput, type PublicSymbol, type ArkExample } from './docs.js';
export { executeTask } from './tasks.js';
export { KnowledgeIndex, type KnowledgeHit } from './knowledge.js';
export { analyzeDiagnostics } from './diagnostics.js';
export { evaluateOutcomes, auditDataset, truthHash, validateEvaluationCases,
  type EvaluationCase, type EvaluationDataset, type EvaluationOutcome } from './evaluation.js';
export { buildPolicy, transformKitModule, DEBUG_KIT_PACKAGE, type BuildPolicy } from './build-policy.js';
export { redact } from './crash.js';
export { integrationPlan, type IntegrationPlan } from './integration.js';
export { crash, importCrash, PATTERNS, matchPatterns, validateLocalEndpoint, crashModelSchema,
  type CrashData, type CrashFacts, type CrashInput, type CrashModelTransport } from './crash.js';
