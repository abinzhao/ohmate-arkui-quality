import { CORE_VERSION } from '@quallens/contracts';
import { governanceOperations, governanceTitles, type GovernanceOperation } from '@quallens/core';
import type { AnalysisExecutor } from '../session/analysis.js';
import type { RegisteredTool } from './toolchain.js';

export function prepareGovernanceTool(id: string, root: string, analyze: AnalysisExecutor): RegisteredTool {
  const operation = id.slice('govern.'.length) as GovernanceOperation;
  if (!governanceOperations.includes(operation)) throw Error('GOVERNANCE_OPERATION');
  const text = { type: 'string', minLength: 1, maxLength: 4096 };
  const properties: Record<string, unknown> = { product: text };
  if (['impact', 'tests'].includes(operation)) properties.changedFiles = { type: 'array', maxItems: 5000, items: text };
  if (['tests', 'privacy', 'size', 'lifecycle', 'power'].includes(operation)) properties.report = text;
  if (['size', 'power'].includes(operation)) properties.baseline = text;
  if (operation === 'size') { properties.archive = text; properties.baselineArchive = text; }
  if (operation === 'accessibility') properties.requiredLocales = { type: 'array', maxItems: 64,
    items: { type: 'string', pattern: '^[a-z]{2,3}(?:_[A-Za-z0-9]{2,8}){0,2}$' } };
  return { descriptor: { id, version: CORE_VERSION, description: `${governanceTitles[operation]}：只读工程与显式证据，输出发现、位置、建议和未验证项`,
    effect: 'read', requiredCapabilities: [], resourceLocks: [], timeoutMs: 180000, outputLimit: 1024 * 1024,
    inputSchema: { type: 'object', additionalProperties: false, properties }, outputSchema: {} },
    handler: async (args, signal) => {
      const run = await analyze('governance', { ...args, projectRoot: root, operation }, signal);
      const findings = run.findings.slice(0, 50);
      const evidence = run.evidence.slice(0, 20);
      const scope = run.scope.slice(0, 200);
      const missing = run.missing.slice(0, 20);
      if (run.findings.length > findings.length) {
        missing.push(`发现 ${run.findings.length} 项，超过工具输出上限；已保留前 ${findings.length} 项`);
        run.status = 'incomplete';
      }
      if (run.scope.length > scope.length) {
        missing.push(`治理范围 ${run.scope.length} 个文件，超过单次输出上限；已保留前 ${scope.length} 个路径`);
        run.status = 'incomplete';
      }
      const data = run.data && typeof run.data === 'object' ? run.data as Record<string, unknown> : {};
      const sections = Array.isArray(data.sections) ? data.sections.slice(0, 12).map(section => {
        const item = section as Record<string, unknown>;
        return { ...item, rows: Array.isArray(item.rows) ? item.rows.slice(0, 100) : [] };
      }) : undefined;
      const notes = Array.isArray(data.notes) ? data.notes.slice(0, 20) : undefined;
      const compact = {
        schemaVersion: run.schemaVersion, runId: run.runId, taskType: run.taskType, producer: run.producer,
        projectId: run.projectId, scope, inputHash: run.inputHash, environment: run.environment,
        status: run.status, startedAt: run.startedAt, finishedAt: run.finishedAt,
        findings, evidence, missing, errors: run.errors,
        ...(sections ? { sections } : {}), ...(notes ? { notes } : {}),
        ...(run.specHash ? { specHash: run.specHash } : {}),
      };
      return { data: compact, status: run.status === 'completed' ? 'completed' : run.status === 'cancelled' ? 'cancelled' : 'incomplete',
        missing: [...missing, ...run.errors], evidence };
    } };
}
