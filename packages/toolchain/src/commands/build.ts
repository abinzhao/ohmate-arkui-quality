import fs from 'node:fs/promises';
import path from 'node:path';
import JSON5 from 'json5';
import { stableHash } from '@quallens/contracts';
import { fileIdentity, type FileIdentity, type ToolchainSnapshot, ToolchainResolver } from '../discovery/resolver.js';
import type { ProcessCommand, ProcessResult } from '../process/runner.js';

export interface BuildSelection { product: string; buildMode: 'debug' | 'release'; debugKitRequest: 'auto' | 'on' | 'off' }
export interface BuildPlan {
  schemaVersion: 1; projectRoot: string; kind: 'sync' | 'build'; selection: BuildSelection; identity: string;
  inputs: FileIdentity[]; steps: (ProcessCommand & { label: string })[]; toolchain: ToolchainSnapshot;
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
  for (const module of profile.modules) {
    if (typeof module.srcPath !== 'string') throw Error('PROJECT_MODULE');
    const folder = path.resolve(projectRoot, module.srcPath);
    if (!folder.startsWith(projectRoot + path.sep)) throw Error('PROJECT_PATH');
    for (const file of ['build-profile.json5', 'oh-package.json5', 'hvigorfile.ts', 'src/main/module.json5'])
      await read(path.relative(projectRoot, path.join(folder, file)));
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
  return { schemaVersion: 1, projectRoot, kind, selection: structuredClone(selection), steps, inputs, toolchain: snapshot,
    identity: stableHash({ projectRoot, kind, selection, inputs, steps, toolchain: snapshot.identity }) };
}
export async function verifyBuild(resolver: ToolchainResolver, plan: BuildPlan): Promise<void> {
  await resolver.verify(plan.toolchain);
  for (const file of plan.inputs) {
    const current = await fileIdentity(file.path);
    if (current.hash !== file.hash || current.realPath !== file.realPath) throw Error('BUILD_INPUT_CHANGED');
  }
}
export async function executeBuild(resolver: ToolchainResolver, plan: BuildPlan, signal: AbortSignal,
  onStep?: (label: string) => void): Promise<{ status: 'completed' | 'incomplete' | 'failed' | 'cancelled';
    exitCode: number | null; truncated: boolean; planIdentity: string; steps: (ProcessResult & { label: string })[] }> {
  const results: (ProcessResult & { label: string })[] = [];
  let status: 'completed' | 'incomplete' | 'failed' | 'cancelled' = 'completed';
  for (const step of plan.steps) {
    signal.throwIfAborted();
    await verifyBuild(resolver, plan); onStep?.(step.label);
    const result = await resolver.runner.run(step, signal);
    results.push({ ...result, label: step.label });
    if (result.status !== 'completed') {
      status = result.status === 'cancelled' ? 'cancelled' :
        /RELEASE_GUARD: incomplete/.test(result.stdout + result.stderr) ? 'incomplete' : 'failed';
      break;
    }
  }
  return { status, exitCode: results.at(-1)?.exitCode ?? null, truncated: results.some(r => r.truncated),
    planIdentity: plan.identity, steps: results };
}
