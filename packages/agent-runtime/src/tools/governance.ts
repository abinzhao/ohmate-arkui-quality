import { CORE_VERSION, stableHash } from '@quallens/contracts';
import { governanceOperations, governanceTitles, type GovernanceOperation } from '@quallens/core';
import type { AnalysisExecutor } from '../session/analysis.js';
import type { RegisteredTool } from './toolchain.js';

export function prepareGovernanceTool(id: string, root: string, analyze: AnalysisExecutor): RegisteredTool {
  const operation = id.slice('govern.'.length) as GovernanceOperation;
  if (!governanceOperations.includes(operation)) throw Error('GOVERNANCE_OPERATION');
  const text = { type: 'string', minLength: 1, maxLength: 4096 };
  const properties: Record<string, unknown> = { product: text,
    offset: { type: 'integer', minimum: 0, maximum: 2000 }, limit: { type: 'integer', minimum: 1, maximum: 50 },
    pageKey: { type: 'string', pattern: '^[a-f0-9]{64}$' } };
  if (['impact', 'tests'].includes(operation)) properties.changedFiles = { type: 'array', maxItems: 5000, items: text };
  if (['tests', 'privacy', 'size', 'lifecycle', 'power'].includes(operation)) properties.report = text;
  if (['size', 'power'].includes(operation)) properties.baseline = text;
  if (operation === 'size') { properties.archive = text; properties.baselineArchive = text; }
  if (operation === 'accessibility') properties.requiredLocales = { type: 'array', maxItems: 64,
    items: { type: 'string', pattern: '^[a-z]{2,3}(?:_[A-Za-z0-9]{2,8}){0,2}$' } };
  if (operation === 'accessibility') {
    properties.offset = { type: 'integer', minimum: 0, maximum: Number.MAX_SAFE_INTEGER };
    properties.matrixDevice = { enum: ['phone', 'foldable', 'tablet', 'pc'] };
    properties.matrixSource = text;
  }
  return { descriptor: { id, version: CORE_VERSION, description: `${governanceTitles[operation]}：只读工程与显式证据，输出发现、位置、建议和未验证项`,
    effect: 'read', requiredCapabilities: [], resourceLocks: [], timeoutMs: 180000, outputLimit: 1024 * 1024,
    inputSchema: { type: 'object', additionalProperties: false, properties }, outputSchema: {} },
    handler: async (args, signal) => {
      const { offset: start = 0, limit: size = 50, pageKey, ...input } = args;
      const offset = Number(start), limit = Number(size);
      const matrix = operation === 'accessibility' && (input.matrixDevice !== undefined || input.matrixSource !== undefined);
      if (!Number.isSafeInteger(offset) || offset < 0 || (!matrix && offset > 2000) || !Number.isInteger(limit) || limit < 1 || limit > 50)
        throw Error('GOVERNANCE_PAGE_RANGE: 偏移超出范围或单页条数不在 1–50 内');
      if (offset > 0 && !pageKey) throw Error('GOVERNANCE_PAGE_KEY_REQUIRED: 续页须使用上一页的 key');
      const run = await analyze('governance', { ...input, projectRoot: root, operation,
        ...(matrix ? { matrixOffset: offset, matrixLimit: limit } : {}) }, signal);
      const ordered = [...run.findings].sort((a, b) => a.file.localeCompare(b.file, 'en') ||
        a.range.start - b.range.start || a.id.localeCompare(b.id, 'en'));
      // 将续页绑定到本工程、本次输入和可见发现，防止合并两次不同分析。
      const key = stableHash([run.projectId, run.inputHash, run.status, matrix ? 'matrix' : 'findings', ordered.map(finding => finding.id)]);
      if (pageKey !== undefined && pageKey !== key) throw Error('GOVERNANCE_PAGE_STALE: 治理输入或结果已变化，请从第一页重新读取');
      const data = run.data && typeof run.data === 'object' ? run.data as Record<string, unknown> : {};
      const details = data.details as Record<string, unknown> | undefined;
      const matrixPage = details?.matrixPage as ({ total: number } & Record<string, unknown>) | undefined;
      if (offset > (matrixPage?.total ?? ordered.length)) throw Error('GOVERNANCE_PAGE_RANGE: 偏移超出总数');
      const findingOffset = matrix ? 0 : offset;
      const findings = matrix ? [] : ordered.slice(findingOffset, findingOffset + limit);
      const end = findingOffset + findings.length;
      const findingPage = { key, total: ordered.length, offset: findingOffset, end, nextOffset: end < ordered.length ? end : null };
      const evidence = run.evidence.slice(0, 20);
      const scope = run.scope.slice(0, 200);
      const missing = run.missing.slice(0, 20);
      if (run.scope.length > scope.length) {
        missing.push(`治理范围 ${run.scope.length} 个文件，超过单次输出上限；已保留前 ${scope.length} 个路径`);
        run.status = 'incomplete';
      }
      const sections = Array.isArray(data.sections) ? data.sections.slice(0, 12).map(section => {
        const item = section as Record<string, unknown>;
        return { ...item, rows: Array.isArray(item.rows) ? item.rows.slice(0, 100) : [] };
      }) : undefined;
      const notes = Array.isArray(data.notes) ? data.notes.slice(0, 20) : undefined;
      const compact = {
        schemaVersion: run.schemaVersion, runId: run.runId, taskType: run.taskType, producer: run.producer,
        projectId: run.projectId, scope, inputHash: run.inputHash, environment: run.environment,
        status: run.status, startedAt: run.startedAt, finishedAt: run.finishedAt,
        findings, ...(matrixPage ? { matrixPage: { ...matrixPage, key }, findingTotal: ordered.length } : { findingPage }),
        evidence, missing, errors: run.errors,
        ...(sections ? { sections } : {}), ...(notes ? { notes } : {}),
        ...(run.specHash ? { specHash: run.specHash } : {}),
      };
      return { data: compact, status: run.status === 'completed' ? 'completed' : run.status === 'cancelled' ? 'cancelled' : 'incomplete',
        missing: [...missing, ...run.errors], evidence };
    } };
}
