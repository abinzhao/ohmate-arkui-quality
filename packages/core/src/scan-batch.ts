import { randomUUID } from 'node:crypto';
import { stableHash, type QualityRun, type TextSnapshot } from '@quallens/contracts';
import { scan, type ScanInput, type ScanQualityData } from './scan.js';
import { projectTaskReport } from './task-spec.js';
import type { QualityDimension, QualityDimensionId } from './quality-analysis.js';

export interface ScanBatchLimits { maxFiles?: number; maxBytes?: number }
export interface ScanBatchMeta {
  batchCount: number; files: number; bytes: number; truncated?: boolean; next?: string | null; gaps?: string[];
}

/** Project-level dimensions are read once from the project, not once per batch. */
const PROJECT_DIMENSIONS = new Set<QualityDimensionId>(['dependencies', 'ohpm-size', 'localization', 'color-modes']);
const DEFAULT_FILES = 1000;
const DEFAULT_BYTES = 12 * 1024 * 1024;

/** Split a stable, caller-ordered file list into bounded batches without dropping or reordering files. */
export function planScanBatches(files: TextSnapshot[], limits: ScanBatchLimits = {}): { batches: TextSnapshot[][]; bytes: number } {
  const maxFiles = limits.maxFiles ?? DEFAULT_FILES, maxBytes = limits.maxBytes ?? DEFAULT_BYTES;
  if (!Number.isInteger(maxFiles) || maxFiles < 1 || maxFiles > 5000) throw Error('LIMIT: maxFiles');
  if (!Number.isInteger(maxBytes) || maxBytes < 1 || maxBytes > 32 * 1024 * 1024) throw Error('LIMIT: maxBytes');
  const batches: TextSnapshot[][] = [];
  let current: TextSnapshot[] = [], bytes = 0, total = 0;
  for (const file of files) {
    const size = Buffer.byteLength(file.text);
    if (size > maxBytes) throw Error(`SIZE: ${file.file} 超过单批字节上限`);
    if (current.length && (current.length >= maxFiles || bytes + size > maxBytes)) {
      batches.push(current); current = []; bytes = 0;
    }
    current.push(file); bytes += size; total += size;
  }
  if (current.length) batches.push(current);
  return { batches, bytes: total };
}

function dimensionStatus(dimension: QualityDimension): QualityDimension['status'] {
  return !dimension.checkedFiles.length ? 'missing' : dimension.missing.length ? 'partial' :
    dimension.findingIds.length ? 'risk' : 'checked';
}

function mergeMetrics(target: Record<string, number | string | boolean>, source: Record<string, number | string | boolean>) {
  for (const [key, value] of Object.entries(source)) {
    const current = target[key];
    if (current === undefined) { target[key] = value; continue; }
    if (typeof value === 'number' && typeof current === 'number') target[key] = Math.max(current, value);
  }
}

/**
 * Merge supplementary batch runs into one report.
 *
 * Counts and gaps are preserved: file scope is the union of every batch, findings
 * are deduplicated by their stable id, and a truncated batch keeps an explicit gap
 * instead of pretending the merge covered the whole project.
 */
export function mergeScanRuns(runs: QualityRun[], meta: ScanBatchMeta): QualityRun {
  if (!runs.length) throw Error('SCAN_BATCH: 没有可合并的批次');
  const base = runs[0];
  const findings = [...new Map(runs.flatMap(run => run.findings).map(finding => [finding.id, finding])).values()];
  const evidence = [...new Map(runs.flatMap(run => run.evidence).map(item => [item.id, item])).values()];
  const missing = [...new Set([...runs.flatMap(run => run.missing), ...(meta.gaps ?? [])])];
  const errors = [...new Set(runs.flatMap(run => run.errors))];
  const scope = [...new Set(runs.flatMap(run => run.scope))];
  const live = new Set(findings.map(finding => finding.id));
  const data = base.data as ScanQualityData | undefined;
  const batches = runs.map((run, index) => {
    const runData = run.data as ScanQualityData | undefined;
    return { index, files: run.scope.length, findings: run.findings.length, evidence: run.evidence.length,
      status: run.status, inputHash: run.inputHash, timings: runData?.timings ?? {},
      incremental: runData?.incremental ?? null };
  });
  let mergedData: ScanQualityData | undefined;
  if (data?.qualityDimensions) {
    const projectBase = runs.find(run => {
      const dimensions = (run.data as ScanQualityData | undefined)?.qualityDimensions;
      return dimensions?.some(dimension => PROJECT_DIMENSIONS.has(dimension.id) && dimension.checkedFiles.length);
    });
    const projectDimensions = (projectBase?.data as ScanQualityData | undefined)?.qualityDimensions;
    mergedData = {
      ...data,
      qualityDimensions: data.qualityDimensions.map(dimension => {
        const parts = runs.map(run => (run.data as ScanQualityData | undefined)?.qualityDimensions
          ?.find(candidate => candidate.id === dimension.id)).filter((item): item is QualityDimension => !!item);
        const project = PROJECT_DIMENSIONS.has(dimension.id) ? projectDimensions?.find(item => item.id === dimension.id) : undefined;
        const metrics: Record<string, number | string | boolean> = {};
        for (const part of parts) mergeMetrics(metrics, part.metrics);
        const merged: QualityDimension = {
          ...dimension,
          checkedFiles: [...new Set(parts.flatMap(part => part.checkedFiles))].sort(),
          findingIds: [...new Set(parts.flatMap(part => part.findingIds))].filter(id => live.has(id)),
          missing: [...new Set(parts.flatMap(part => part.missing))],
          missingEn: [...new Set(parts.flatMap(part => part.missingEn))],
          metrics: project ? { ...project.metrics } : metrics
        };
        merged.status = dimensionStatus(merged);
        return merged;
      }),
      qualityInputs: {
        files: [...new Map(runs.flatMap(run => (run.data as ScanQualityData | undefined)?.qualityInputs.files ?? [])
          .map(file => [file.file, file])).values()],
        missing: [...new Set(runs.flatMap(run => (run.data as ScanQualityData | undefined)?.qualityInputs.missing ?? []))],
        missingEn: [...new Set(runs.flatMap(run => (run.data as ScanQualityData | undefined)?.qualityInputs.missingEn ?? []))]
      },
      ...(data.moduleScope ? { moduleScope: data.moduleScope } : {}),
      excluded: mergeExcluded(runs),
      incremental: mergeIncremental(runs),
      batches
    } as ScanQualityData;
  }
  const status: QualityRun['status'] = runs.some(run => run.status === 'cancelled') ? 'cancelled' :
    (meta.gaps?.length ?? 0) > 0 ? 'incomplete' :
    runs.every(run => run.status === 'failed') ? 'failed' :
    runs.every(run => run.status === 'completed') ? 'completed' : 'incomplete';
  const merged: QualityRun = {
    ...base, runId: randomUUID(), status, scope,
    inputHash: stableHash({ batches: runs.map(run => run.inputHash), meta }),
    findings, evidence, missing, errors,
    // A merged report is not any single batch's task spec; drop the per-batch identity.
    spec: undefined, specHash: undefined,
    ...(mergedData ? { data: mergedData } : {}),
    environment: { ...base.environment, batches: meta.batchCount, batchFiles: meta.files, batchBytes: meta.bytes }
  };
  merged.report = projectTaskReport(merged);
  return merged;
}

function mergeExcluded(runs: QualityRun[]): ScanQualityData['excluded'] {
  const parts = runs.map(run => (run.data as ScanQualityData | undefined)?.excluded).filter(Boolean);
  if (!parts.length) return undefined;
  const reasons = new Map<string, { pattern: string; reason: string; count: number }>();
  for (const part of parts) for (const item of part!.reasons) {
    const key = `${item.pattern}\u0000${item.reason}`;
    const previous = reasons.get(key);
    reasons.set(key, { pattern: item.pattern, reason: item.reason, count: (previous?.count ?? 0) + item.count });
  }
  return { test: parts.reduce((sum, part) => sum + part!.test, 0),
    configured: parts.reduce((sum, part) => sum + part!.configured, 0), reasons: [...reasons.values()] };
}

function mergeIncremental(runs: QualityRun[]): ScanQualityData['incremental'] {
  const parts = runs.map(run => (run.data as ScanQualityData | undefined)?.incremental).filter(Boolean);
  if (!parts.length) return undefined;
  const hits = parts.reduce((sum, part) => sum + part!.hits, 0);
  const misses = parts.reduce((sum, part) => sum + part!.misses, 0);
  return { enabled: true, status: hits === hits + misses && hits > 0 ? 'hit' : hits > 0 ? 'partial' : 'miss',
    files: parts.reduce((sum, part) => sum + part!.files, 0), hits, misses,
    entries: parts.reduce((sum, part) => sum + part!.entries, 0),
    // Each batch rewrites the same cache file, so the saved count is a high-water mark.
    saved: Math.max(...parts.map(part => part!.saved)),
    bytes: Math.max(...parts.map(part => part!.bytes)), truncated: parts.some(part => part!.truncated) };
}

/** Scan a caller-supplied file list in bounded batches and merge the report. */
export async function scanBatched(input: ScanInput, limits: ScanBatchLimits = {}): Promise<QualityRun> {
  const { batches, bytes } = planScanBatches(input.files, limits);
  if (batches.length <= 1) {
    const run = await scan(input);
    const data = run.data as ScanQualityData | undefined;
    if (data) data.batches = [{ index: 0, files: run.scope.length, findings: run.findings.length,
      evidence: run.evidence.length, status: run.status, inputHash: run.inputHash, timings: data.timings ?? {}, incremental: data.incremental ?? null }];
    return run;
  }
  const runs: QualityRun[] = [];
  for (const files of batches) {
    input.signal?.throwIfAborted();
    runs.push(await scan({ ...input, files }));
  }
  return mergeScanRuns(runs, { batchCount: batches.length, files: input.files.length, bytes });
}

