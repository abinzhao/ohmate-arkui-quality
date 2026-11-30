import fs from 'node:fs/promises';
import path from 'node:path';
import { analysisInputName } from './deep/input.js';
import type { CrashFacts, CrashFrame, FaultPattern } from './crash-patterns.js';
import type { CrashSymbolsResult } from './crash.js';

interface FaultSite extends CrashFrame {
  frameIndex: number;
  evidenceId: string;
}
type SourceSite = FaultSite & { file: string; line: number };
export interface FaultLocation {
  buildMatch: 'unverified' | 'manifest-match' | 'conflict';
  observedFrame?: FaultSite;
  sourceReference?: SourceSite;
  callerContext?: SourceSite;
  triggerSite?: SourceSite & { basis: 'project-path' | 'matched-map' };
  changeSite?: FaultSite;
  missing: string[];
}
interface RepairOption { when: string; action: string; verify: string }
export interface FaultRepairPlan {
  status: 'conditional' | 'needs-evidence';
  location?: FaultLocation['triggerSite'];
  evidenceIds: string[];
  missing: string[];
  options: RepairOption[];
  verification: 'not-run';
  verificationStages: { staticRescan: 'not-run' | 'attached' | 'rejected'; deviceRetest: 'not-run' | 'attached' | 'rejected' };
}

const moduleSourcePath = /^(.+?)\/src\/main\/(?:ets|js)\/.+\.(?:ets|ts)$/;

function sourcePosition(frame: CrashFrame, frameIndex: number): SourceSite | undefined {
  return frame.file && Number.isSafeInteger(frame.line) && frame.line! > 0
    ? { ...frame, file: frame.file, line: frame.line!, frameIndex, evidenceId: `fact:frame:${frameIndex}` }
    : undefined;
}

/** A historical app frame can precede a current-project caller even when its source cannot be resolved. */
function isAppSourceFrame(file: string): boolean {
  const compiled = /^([^|/]+)\|\1\|[^|]+\|(src\/main\/(?:ets|js)\/[^|]+\.(?:ets|ts))$/.exec(file);
  const candidate = compiled ? `${compiled[1]}/${compiled[2]}` : file;
  return moduleSourcePath.test(candidate) && !/(?:^|\/)(?:oh_modules|node_modules|vendor|build|generated|dist)(?:\/|$)/i.test(candidate);
}

async function localProjectFile(root: string, file: string): Promise<string | undefined> {
  const relative = path.isAbsolute(file) ? path.relative(root, file).split(path.sep).join('/') : file;
  try {
    analysisInputName(relative);
    const moduleSource = moduleSourcePath.exec(relative);
    if (!moduleSource || /(?:^|\/)(?:build|generated|vendor|dist)(?:\/|$)/i.test(relative)) return;
    let target = root;
    for (const part of relative.split('/')) {
      target = path.join(target, part);
      if ((await fs.lstat(target)).isSymbolicLink()) return;
    }
    const module = path.join(root, moduleSource[1]);
    if (!(await fs.lstat(path.join(module, 'oh-package.json5'))).isFile() ||
        !(await fs.lstat(path.join(module, 'src/main/module.json5'))).isFile() ||
        !(await fs.lstat(target)).isFile()) return;
    return relative;
  } catch { return; }
}

/** Current workspace ownership is a navigation lead; it does not prove fault-build source identity. */
export async function locateFault(input: { projectRoot: string; facts: CrashFacts; symbols?: CrashSymbolsResult;
  faultBuildIds: string[]; declaredBuildId?: string; signal?: AbortSignal }): Promise<FaultLocation> {
  const { facts, symbols } = input;
  const ids = new Set([ ...input.faultBuildIds, input.declaredBuildId, symbols?.manifestBuildId ].filter(Boolean));
  const conflict = ids.size > 1 || symbols?.identityConflict === true;
  const matched = !conflict && !!symbols?.manifestBuildId && input.faultBuildIds.includes(symbols.manifestBuildId);
  const result: FaultLocation = {
    buildMatch: conflict ? 'conflict' : matched ? 'manifest-match' : 'unverified',
    ...(facts.frames[0] ? { observedFrame: { ...facts.frames[0], frameIndex: 0, evidenceId: 'fact:frame:0' } } : {}),
    missing: []
  };
  if (facts.family === 'native') {
    // Native facts already contain only the fault thread, never auxiliary threads or allocator histories.
    const frameIndex = facts.frames.findIndex((frame, index) => !!sourcePosition(frame, index));
    if (frameIndex >= 0) result.sourceReference = sourcePosition(facts.frames[frameIndex], frameIndex);
  }
  if (conflict) {
    result.missing.push('故障构建与输入的构建或符号声明冲突；请补同一构建的材料。');
    return result;
  }
  if (facts.family === 'js') {
    const root = await fs.realpath(input.projectRoot).catch(() => undefined);
    let unresolvedAppFrame = false;
    if (root) for (const [frameIndex, frame] of facts.frames.entries()) {
      // The Crash task records a terminal cancelled report; stop the optional search without throwing.
      if (input.signal?.aborted) break;
      const site = sourcePosition(frame, frameIndex);
      if (!site) continue;
      const mapping = matched ? symbols?.frames.find(candidate => candidate.verified &&
        candidate.generated.file === frame.file && candidate.generated.line === frame.line &&
        candidate.generated.column === frame.column)?.original : undefined;
      const mappedFile = mapping && await localProjectFile(root, mapping.file);
      if (mapping && mappedFile) {
        const mappedSite = { ...site, ...mapping, file: mappedFile };
        if (unresolvedAppFrame) result.callerContext = mappedSite;
        else result.triggerSite = { ...mappedSite, basis: 'matched-map' };
        break;
      }
      const file = await localProjectFile(root, site.file);
      if (file) {
        const localSite = { ...site, file };
        if (unresolvedAppFrame) result.callerContext = localSite;
        else result.triggerSite = { ...localSite, basis: 'project-path' };
        break;
      }
      unresolvedAppFrame ||= isAppSourceFrame(site.file);
    }
  }
  if (result.callerContext) result.missing.push('更靠近故障的应用帧未还原；后续帧仅作调用上下文，请补同构建 SourceMap。');
  else if (!result.triggerSite && facts.family === 'js') result.missing.push('未找到可核对的工程源码帧；补充同构建 SourceMap 或完整调用栈。');
  if (result.triggerSite?.basis !== 'matched-map' && facts.family === 'js')
    result.missing.push('故障构建与当前源码对应关系未核对。');
  return result;
}

const playbooks: Record<string, RepairOption[]> = {
  'JS-UNDEFINED-READ': [
    { when: '对象允许为空，如首次加载或页面已退出', action: '在读取前进入明确的空态、加载态或退出分支，保留正常对象的原有显示。',
      verify: '用空、正常和退出后异步返回三种情况复跑，确认状态正确且不产生同类 faultlog。' },
    { when: '按业务契约对象必需存在', action: '修正上游创建或赋值顺序；只有数据就绪才允许操作，并把加载失败传给调用者。',
      verify: '复跑首次加载、快速操作和加载失败，确认必需对象未初始化时不会进入读取路径。' }
  ],
  'JS-NOT-CALLABLE': [
    { when: '接口规定回调为可选', action: '在调用边界按契约处理未提供的回调；存在但类型错误时报告输入错误。',
      verify: '复跑未提供、合法回调及误传非函数三种输入，核对回调次数和错误反馈。' },
    { when: '必须有回调，但注册尚未完成或对象已释放', action: '修正回调注册、释放和异步完成的顺序，只让有效会话的回调进入调用路径。',
      verify: '复跑首次调用、退出后异步返回及重复进入，确认回调不丢失也不重复。' }
  ],
  'JS-JSON': [
    { when: '失败输入是空响应、错误页或非 JSON', action: '在解析前按协议处理状态码、内容类型和空响应；仅对预期 JSON 执行解析。',
      verify: '复跑原响应、合法 JSON、允许的空响应和错误响应，核对各分支的返回状态。' },
    { when: '业务要求 JSON，但原始输入截断或格式非法', action: '修正产生或传输该输入的边界；解析失败时保留可诊断的错误反馈。',
      verify: '用原截断或非法输入与完整输入复跑，确认拒绝非法输入且正常数据行为不变。' }
  ],
  'JS-URI': [
    { when: '入口接受外部输入，且原始百分号转义非法', action: '在解码边界拒绝非法组件并返回明确的输入错误，不继续使用部分结果。',
      verify: '复跑原非法值、合法转义和普通值，确认只拒绝非法输入。' },
    { when: '上游已解码或业务代码把原文与编码值混用', action: '统一输入契约，只在规定的入口解码一次，调用链明确区分原文与编码文本。',
      verify: '复跑含字面百分号、多字节字符及已解码值，核对最终值不发生二次变化。' }
  ],
  'JS-BUSINESS-EXCEPTION': [
    { when: '已经核对实际 Kit/API、错误码、原始入参与对应 SDK 文档', action: '按该接口要求修正触发前提；在真实异步拒绝或抛出边界保留错误码并进入明确的恢复或失败状态。',
      verify: '以原失败条件、合法调用和恢复失败重试，核对提示及业务状态。' }
  ]
};

export function faultRepairPlan(facts: CrashFacts, location: FaultLocation,
  best?: { pattern: FaultPattern; evidenceIds: string[] }): FaultRepairPlan {
  const lead = location.triggerSite ?? location.callerContext;
  const evidenceIds = [...new Set([...(best?.evidenceIds ?? []), ...(lead ? [lead.evidenceId] : [])])];
  const candidate = best && Object.hasOwn(playbooks, best.pattern.id) ? playbooks[best.pattern.id] : undefined;
  const options = lead && candidate ? candidate : [];
  const missing = [...location.missing, ...(options.length
    ? ['核对原始失败输入、调用契约与实际触发条件，再选择方案。']
    : facts.family === 'native' ? ['补充故障线程栈、触发断言或检测器记录，以及同构建 Native 符号。']
      : facts.family === 'freeze' ? ['补充同一事故、同一目标线程的同期采样与等待依赖。']
        : best?.pattern.id === 'JS-OOM' ? ['补充同一事故的堆快照和内存变化；分配失败不能确认泄漏。']
          : ['当前证据不足以给出代码改动；补充实际调用和触发数据。'])];
  return { status: options.length ? 'conditional' : 'needs-evidence', location: location.triggerSite,
    evidenceIds, missing, options, verification: 'not-run',
    verificationStages: { staticRescan: 'not-run', deviceRetest: 'not-run' } };
}
