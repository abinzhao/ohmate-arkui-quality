import fs from 'node:fs/promises';
import path from 'node:path';
import JSON5 from 'json5';
import { bindBuildArtifacts, buildArtifactTargets, collectBuildArtifacts, contentHash, stableHash, type BuildArtifactTarget } from '@quallens/contracts';
import { fileIdentity, type FileIdentity, type ToolchainSnapshot, ToolchainResolver } from '../discovery/resolver.js';
import type { ProcessCommand, ProcessResult } from '../process/runner.js';
import { BuildDiagnostics } from './build-diagnostics.js';

export interface BuildSelection { product: string; buildMode: 'debug' | 'release'; debugKitRequest: 'auto' | 'on' | 'off' }
export interface BuildPlan {
  schemaVersion: 1; projectRoot: string; kind: 'sync' | 'build'; selection: BuildSelection; identity: string;
  inputs: FileIdentity[]; steps: (ProcessCommand & { label: string })[]; toolchain: ToolchainSnapshot;
  artifactTargets?: BuildArtifactTarget[];
}
/** Only fixed official entrypoints. No caller-supplied task, shell fragment, environment override or clean flag. */
export async function prepareBuild(resolver: ToolchainResolver, snapshot: ToolchainSnapshot, root: string,
  kind: 'sync' | 'build', selection: BuildSelection): Promise<BuildPlan> {
  if (!['sync', 'build'].includes(kind) || !['debug', 'release'].includes(selection.buildMode) ||
    !['auto', 'on', 'off'].includes(selection.debugKitRequest)) throw Error('BUILD_ARGUMENT');
  if (!snapshot.tools.node || !snapshot.tools.hvigor || kind === 'sync' && !snapshot.tools.ohpm || !snapshot.tools.java || !snapshot.sdk)
    throw Error('TOOLCHAIN_INCOMPLETE');
  const projectRoot = await fs.realpath(root), inputs: FileIdentity[] = [];
  const read = async (relative: string) => {
    const file = path.join(projectRoot, relative), stat = await fs.lstat(file);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 1024 * 1024) throw Error('PROJECT_FILE');
    const identity = await fileIdentity(file);
    if (!identity.realPath.startsWith(projectRoot + path.sep)) throw Error('PROJECT_PATH');
    inputs.push(identity);
    return fs.readFile(file, 'utf8');
  };
  const profile = JSON5.parse(await read('build-profile.json5'));
  await read('oh-package.json5'); await read('hvigorfile.ts'); await read('AppScope/app.json5');
  if (!Array.isArray(profile.modules) || profile.modules.length < 1 || profile.modules.length > 128 ||
    !profile.app?.products?.some((p: { name: string }) => p.name === selection.product) ||
    !profile.app?.buildModeSet?.some((p: { name: string }) => p.name === selection.buildMode))
    throw Error('BUILD_SELECTION');
  const outputModules: Parameters<typeof buildArtifactTargets>[0] = [];
  for (const module of profile.modules) {
    if (typeof module.srcPath !== 'string') throw Error('PROJECT_MODULE');
    const folder = path.resolve(projectRoot, module.srcPath);
    if (!folder.startsWith(projectRoot + path.sep)) throw Error('PROJECT_PATH');
    for (const file of ['build-profile.json5', 'oh-package.json5', 'hvigorfile.ts'])
      await read(path.relative(projectRoot, path.join(folder, file)));
    const descriptor = JSON5.parse(await read(path.relative(projectRoot, path.join(folder, 'src/main/module.json5'))));
    if (typeof module.name === 'string' && descriptor.module?.name === module.name && typeof descriptor.module?.type === 'string')
      outputModules.push({ name: module.name, path: path.relative(projectRoot, folder).split(path.sep).join('/'),
        type: descriptor.module.type, targets: Array.isArray(module.targets) ?
          module.targets.filter((t: { name?: unknown; applyToProducts?: unknown }) => typeof t?.name === 'string' && Array.isArray(t.applyToProducts))
            .map((t: { name: string; applyToProducts: string[] }) => ({ name: t.name, products: t.applyToProducts })) : [] });
  }
  for (const file of ['quallens.config.json5', '.quallens/integration.json'])
    if (await fs.lstat(path.join(projectRoot, file)).then(() => true, error => {
      if (error.code === 'ENOENT') return false; throw error;
    })) await read(file);
  const env = { ...resolver.environment(snapshot), QUALLENS_DEBUG_KIT: selection.debugKitRequest };
  const common = ['--mode', 'project', '-p', `product=${selection.product}`, '-p', `buildMode=${selection.buildMode}`, '--no-daemon'];
  const step = (label: string, script: string, args: string[]): ProcessCommand & { label: string } => ({
    label, executable: snapshot.tools.node!.realPath, args: [script, ...args], cwd: projectRoot,
    env, timeoutMs: 180000, outputLimit: 256 * 1024
  });
  const steps = kind === 'sync' ? [
    step('安装依赖', snapshot.tools.ohpm!.realPath, ['install', '--all']),
    step('同步配置', snapshot.tools.hvigor.realPath, ['--sync', ...common])
  ] : [step('构建', snapshot.tools.hvigor.realPath, ['assembleApp', ...common])];
  const artifactTargets = kind === 'build' ? buildArtifactTargets(outputModules, selection.product) : undefined;
  return { schemaVersion: 1, projectRoot, kind, selection: structuredClone(selection), steps, inputs, toolchain: snapshot, artifactTargets,
    identity: stableHash({ projectRoot, kind, selection, inputs, steps, toolchain: snapshot.identity, artifactTargets }) };
}
export async function verifyBuild(resolver: ToolchainResolver, plan: BuildPlan): Promise<void> {
  await resolver.verify(plan.toolchain);
  for (const file of plan.inputs) {
    const current = await fileIdentity(file.path);
    if (current.hash !== file.hash || current.realPath !== file.realPath) throw Error('BUILD_INPUT_CHANGED');
  }
}
export async function executeBuild(resolver: ToolchainResolver, plan: BuildPlan, signal: AbortSignal,
  onStep?: (label: string) => void) {
  type Diagnostics = Awaited<ReturnType<BuildDiagnostics['finish']>>;
  const results: (ProcessResult & Diagnostics & { label: string })[] = [];
  let status: 'completed' | 'incomplete' | 'failed' | 'cancelled' = 'completed';
  let artifactBefore: Awaited<ReturnType<typeof collectBuildArtifacts>> | undefined;
  for (const step of plan.steps) {
    signal.throwIfAborted();
    await verifyBuild(resolver, plan); onStep?.(step.label);
    if (plan.artifactTargets?.length)
      artifactBefore = await collectBuildArtifacts(plan.projectRoot, plan.selection.product, plan.artifactTargets, signal);
    const observer = new BuildDiagnostics();
    const result = await resolver.runner.run({ ...step, retainHeadAndTail: true, onChunk: (chunk, stream) => observer.chunk(chunk, stream) }, signal);
    const diagnostics = await observer.finish(plan.projectRoot, result);
    results.push({ ...result, ...diagnostics, label: step.label });
    if (result.status !== 'completed' || diagnostics.buildOutcome === 'failed') {
      status = result.status === 'cancelled' ? 'cancelled' :
        result.status === 'timedOut' ? 'failed' : diagnostics.guardIncomplete ? 'incomplete' : 'failed';
      break;
    }
  }
  const main = (status !== 'completed' ? results.at(-1) : undefined) ??
    results.find(step => step.firstDiagnostic?.severity === 'error') ?? results.find(step => step.firstDiagnostic) ?? results.at(-1);
  let artifactReceipt;
  if (artifactBefore && status !== 'cancelled' && !signal.aborted) {
    const after = await collectBuildArtifacts(plan.projectRoot, plan.selection.product, plan.artifactTargets!, signal);
    const unchanged = await verifyBuild(resolver, plan).then(() => true, () => false);
    const finished = status === 'completed' && results.at(-1)?.buildOutcome === 'completed';
    artifactReceipt = bindBuildArtifacts({ projectId: contentHash(plan.projectRoot), planIdentity: plan.identity,
      product: plan.selection.product, mode: plan.selection.buildMode, toolchainIdentity: plan.toolchain.identity },
    artifactBefore, after, unchanged && finished);
    if (!unchanged || !finished) artifactReceipt.gaps.push('工具、配置或构建终态未确认；未将归档归入本次任务');
  }
  return { status, exitCode: results.at(-1)?.exitCode ?? null, truncated: results.some(r => r.truncated),
    planIdentity: plan.identity, steps: results, diagnosticCoverage: results.some(step => step.diagnosticCoverage === 'partial') ?
      'partial' as const : main?.diagnosticCoverage ?? 'unavailable',
    ...(main?.firstDiagnostic ? { firstDiagnostic: { ...main.firstDiagnostic, step: main.label } } : {}),
    ...(artifactReceipt ? { artifactReceipt } : {}) };
}
