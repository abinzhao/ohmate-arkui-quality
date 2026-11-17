import fs from 'node:fs/promises';
import path from 'node:path';
import type { QualityRun, TaskReport } from '@quallens/contracts';
import type { DesignReviewData, DesignDevice } from '@quallens/core';
import type { CliHost } from './host.js';
import type { Command } from './arguments.js';
import { appGalleryPath, assessUiDesignBrief, copyManagedArtifact, uiDesign, validateUiDesignOptions } from '@quallens/core';
import { outcome, readInput, type CliIO, type CliResult } from './io.js';

function list(value: unknown, limit: number): string[] {
  if (value === undefined) return [];
  const items = String(value).split(',').map(item => item.trim()).filter(Boolean);
  if (items.length > limit) throw Error('CLI_ARGUMENT: 列表项超过上限');
  return [...new Set(items)];
}
async function outputDirectory(root: string, relative: string): Promise<string> {
  appGalleryPath(relative);
  let current = root;
  for (const part of relative.split('/')) {
    current = path.join(current, part);
    await fs.mkdir(current, { mode: 0o700 }).catch(error => { if (error.code !== 'EEXIST') throw error; });
    const stat = await fs.lstat(current);
    if (stat.isSymbolicLink() || !stat.isDirectory()) throw Error('DESIGN_OUTPUT_PATH');
  }
  return current;
}
async function copy(directory: string, root: string, artifact: DesignReviewData['artifacts'][number], signal: AbortSignal): Promise<string> {
  const target = path.join(directory, artifact.name);
  const stat = await fs.lstat(target).catch(error => { if (error.code === 'ENOENT') return undefined; throw error; });
  if (stat && (stat.isSymbolicLink() || !stat.isFile())) throw Error('DESIGN_OUTPUT_PATH');
  await copyManagedArtifact(root, artifact, target, 32 * 1024 * 1024, signal);
  return target;
}
const MAX_DESIGN_INPUT = 2 * 1024 * 1024;

/** Read the `--input` payload as one JSON object. */
async function designPayload(command: Command, io: CliIO): Promise<Record<string, unknown>> {
  const file = command.options.input;
  if (typeof file !== 'string' || !file) throw Error('CLI_ARGUMENT: 需要 --input <file|->');
  const raw = await readInput(file, io, MAX_DESIGN_INPUT);
  let parsed: unknown;
  try { parsed = JSON.parse(raw); } catch { throw Error('CLI_ARGUMENT: --input 必须是 JSON'); }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw Error('CLI_ARGUMENT: --input 必须是 JSON 对象');
  return parsed as Record<string, unknown>;
}

/**
 * Render a model-authored UI document with the project design system.
 *
 * The model never emits HTML: it names pages, sections and items, and the core
 * renderer turns that into the preview, the explanation document and the spec.
 */
async function designGenerate(command: Command, host: CliHost, io: CliIO): Promise<CliResult> {
  const payload = await designPayload(command, io);
  const result = await uiDesign({
    projectRoot: host.root,
    spec: payload.spec as never,
    document: payload.document as never,
    options: payload.options as never,
    ...(typeof payload.parentDesignId === 'string' ? { parentDesignId: payload.parentDesignId } : {}),
    signal: io.signal,
  });
  return outcome({
    designId: result.designId, version: result.version,
    ...(result.parentDesignId ? { parentDesignId: result.parentDesignId } : {}),
    title: result.title, summary: result.summary, options: result.options, assumptions: result.assumptions,
    compliance: result.compliance,
    pages: result.pages.map(page => ({ id: page.id, title: page.title, pageType: page.pageType,
      primaryTask: page.primaryTask ?? '', states: page.states ?? [] })),
    artifactsRoot: result.artifactsRoot, artifacts: result.artifacts,
  }, 'completed', 'OK', []);
}

/** Judge whether a free-form design requirement carries enough to render. */
async function designBrief(command: Command, io: CliIO): Promise<CliResult> {
  const payload = await designPayload(command, io);
  const options = validateUiDesignOptions(payload.options);
  const assessment = assessUiDesignBrief(typeof payload.requirement === 'string' ? payload.requirement : '', options);
  return outcome({ ...assessment, options }, assessment.complete ? 'completed' : 'incomplete',
    assessment.complete ? 'OK' : 'INCOMPLETE', assessment.complete ? [] : assessment.missing.map(item => `缺少${item}`));
}

export async function designCommand(command: Command, host: CliHost, io: CliIO): Promise<CliResult> {
  if (command.name === 'design generate') return designGenerate(command, host, io);
  if (command.name === 'design brief') return designBrief(command, io);
  const o = command.options;
  const devices = list(o.devices, 6) as DesignDevice[];
  const args: Record<string, unknown> = {};
  for (const [flag, key] of [['product', 'product']] as const)
    if (o[flag] !== undefined) args[key] = o[flag];
  if (devices.length) args.devices = devices;
  if (o.pages !== undefined) args.pages = list(o.pages, 64);
  if (o.evidence !== undefined) args.evidence = String(o.evidence);
  if (o.contract !== undefined) args.contract = String(o.contract);
  if (o.baseline) args.baseline = true;
  const run = await host.analysis.execute('design-review', { ...args, projectRoot: host.root }, io.signal) as QualityRun;
  const data = run.data as DesignReviewData;
  let exported: string[] = [];
  if (o.output !== undefined) {
    const directory = await outputDirectory(host.root, String(o.output));
    exported = await Promise.all(data.artifacts.map(artifact => copy(directory, host.root, artifact, io.signal)));
  }
  const status = run.status === 'failed' ? 'failed' : run.status;
  const report = run.report ?? undefined;
  const compactReport: TaskReport | undefined = report ? { ...report, findings: report.findings.slice(0, 20),
    gaps: report.gaps.slice(0, 20) } : undefined;
  const compact = { runId: run.runId, taskType: run.taskType, status: run.status, inputHash: run.inputHash,
    summary: data.summary, findings: run.findings.slice(0, 20), missing: run.missing, exported,
    profile: { product: data.profile.product, devices: data.profile.devices, pages: data.profile.pages.length,
      components: data.profile.components.length, visualSystem: data.profile.visualSystem.colors.length },
    audit: { checkedFiles: data.audit.checkedFiles, dimensions: data.audit.dimensions,
      findings: data.audit.findings.length, missing: data.audit.missing.slice(0, 20),
      summary: data.audit.summary, groups: data.audit.groups.slice(0, 20),
      recommendations: data.audit.recommendations.slice(0, 12), coverage: data.audit.coverage,
      verification: data.audit.verification,
      ...(data.audit.contract ? { contract: data.audit.contract } : {}),
      ...(data.audit.baseline ? { baseline: data.audit.baseline } : {}) },
    theme: data.theme, artifactsRoot: data.artifactsRoot, artifacts: data.artifacts,
    ...(compactReport ? { report: compactReport } : {}) };
  return outcome(compact, status, status === 'completed' ? 'OK' : 'INCOMPLETE', run.missing);
}
