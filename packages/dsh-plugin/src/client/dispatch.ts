/**
 * One-click dispatch: the panel never runs QualLens itself.
 *
 * Every button composes a short instruction and hands it to the current
 * session's model, which then calls the matching `quallens_*` tool. That keeps
 * DSH the only model host and the only approval gate: the panel cannot bypass
 * a tool's approval, and a denied write never runs. When the session controller
 * is unavailable the instruction is copied to the clipboard instead, so the
 * click still produces something the user can paste.
 */
import type { Translate } from './locale.js';

/** The instruction language follows the active DSH language. */
export type Lang = 'zh' | 'en';

/** Values collected by the assets section form. */
export interface AssetsForm {
  title: string;
  subtitle: string;
  cta: string;
  theme: 'light' | 'dark' | 'both';
  devices: string[];
  locale: string;
  shots: string;
  darkShots: string;
  output: string;
  device: string;
  labels: string;
  launch: boolean;
  reinstall: boolean;
}

/** Values collected by the UI design form. */
export interface UiDesignForm {
  requirement: string;
  scope: 'auto' | 'single' | 'suite';
  devices: string[];
  theme: 'system' | 'light' | 'dark';
  style: 'native' | 'spatial' | 'professional' | 'immersive';
  palette: string;
}

/** Values collected by the device section form. */
export interface DeviceForm {
  serial: string;
  bundle: string;
  path: string;
  name: string;
  tail: string;
  level: string;
  follow: string;
  maxFaultLogs: string;
}

/** Values collected by the AppGallery section form. */
export interface AppGalleryForm {
  metadata: string;
  privacyPolicy: string;
  screenshots: string;
  artifact: string;
  device: string;
  labels: string;
  launch: boolean;
  reinstall: boolean;
}

const lines = (value: string): string[] => value.split(/[\n,，]/).map(item => item.trim()).filter(Boolean);
const quoted = (value: string): string => JSON.stringify(value);

function args(pairs: [string, unknown][]): string {
  const kept = pairs.filter(([, value]) => value !== undefined && value !== '' && value !== null)
    .filter(([, value]) => !Array.isArray(value) || (value as unknown[]).length > 0)
    .map(([key, value]) => `${key}=${Array.isArray(value) ? JSON.stringify(value) : typeof value === 'string' ? quoted(value) : String(value)}`);
  return kept.length ? ` (${kept.join(', ')})` : '';
}

/**
 * 工作区常常就是插件仓库本身。不显式收口时，模型会去读实现源码、跑 shell 命令排查，
 * 而不是直接调用已经声明的两个工具，白白烧掉上下文。
 */
const toolOnly = (lang: Lang): string => lang === 'zh'
  ? '本轮只调用上面提到的 QualLens 工具：不要读取或分析插件/仓库源码，不要执行 shell 命令，也不要用其它工具代替。'
  : 'In this turn call only the QualLens tools above: do not read or analyse plugin or repository source, do not run shell commands, and do not substitute other tools.';

const intro = (lang: Lang, tool: string, rest: string): string => lang === 'zh'
  ? `请用 QualLens 的 ${tool} 工具${rest}。不要改用其它命令，不要编辑源码；结果用简短中文总结，并保留报告路径与缺口。`
  : `Use the QualLens ${tool} tool${rest}. Do not substitute other commands and do not edit source; summarize briefly and keep the report path and gaps.`;

/** Compose the instruction for a bare overview action. */
export function actionPrompt(lang: Lang, action: 'status' | 'scan' | 'diagnose' | 'check' | 'deep' | 'govern'): string {
  switch (action) {
    case 'status': return intro(lang, 'quallens_status', args([['checkEnvironment', true]]));
    case 'scan': return intro(lang, 'quallens_scan', args([['scope', 'project']]));
    case 'diagnose': return intro(lang, 'quallens_diagnose', args([]));
    case 'check': return intro(lang, 'quallens_check', args([['action', 'official'], ['mode', 'both']]));
    case 'deep':
      return lang === 'zh'
        ? '请用 QualLens 的 quallens_deep 工具对一个工程内产物做深度分析。我还没有指定产物时，先问我要产物路径和操作（sourcemap/freeze/fd/heap/trace），不要猜路径。不要编辑源码，结果简短总结并保留产物路径与缺口。'
        : 'Use the QualLens quallens_deep tool on one project artifact. If I have not named an artifact, ask me for the path and the operation (sourcemap/freeze/fd/heap/trace) instead of guessing. Do not edit source; summarize briefly and keep the artifact path and gaps.';
    default:
      return lang === 'zh'
        ? '请用 QualLens 的 quallens_govern 工具做一次只读治理分析。我没有指定维度时，默认跑 accessibility，并在结论里说明用的是哪个维度。不要编辑源码，结果简短总结并保留报告路径与缺口。'
        : 'Use the QualLens quallens_govern tool for one read-only governance analysis. When I have not named a dimension, run accessibility and say so in the summary. Do not edit source; summarize briefly and keep the report path and gaps.';
  }
}

/**
 * Compose the fix-preview instruction: the model shows a minimal diff and stops.
 *
 * Nothing is written, so this needs no approval and gives the reader the change
 * to reject a fix before it touches source.
 * @param lang - instruction language.
 * @param count - how many safe-local findings to cover.
 */
export function fixPreviewPrompt(lang: Lang, count: number): string {
  return lang === 'zh'
    ? `请只做修复预览：针对最近一次 QualLens 结果中的发现（最多 ${count} 条，fixCapability="safe-local" 的优先，其余给出人工步骤），逐条给出最小 diff、涉及文件与验证方式。不要写文件、不要执行 fix apply、不要改源码；如果信息不足，说明缺什么。`
    : `Preview fixes only: for up to ${count} findings from the latest QualLens result (fixCapability="safe-local" first, manual steps for the rest), show the minimal diff, the files touched and how to verify each one. Do not write files, do not run fix apply, do not edit source; if evidence is missing, say what is missing.`;
}

/**
 * Compose the apply-and-recheck instruction that closes the fix loop.
 * @param lang - instruction language.
 */
export function fixApplyPrompt(lang: Lang): string {
  return lang === 'zh'
    ? '请应用上一条修复预览里的改动（仅限 safe-local，逐条说明改了什么），然后重跑 QualLens 的 quallens_check 工具 (action="official", mode="both") 并对比修复前后的数量与发现。写文件前按 DSH 审批执行；无法安全应用的条目保留原样并说明原因。'
    : 'Apply the changes from the previous fix preview (safe-local only, naming each edit), then rerun the QualLens quallens_check tool (action="official", mode="both") and compare the counts and findings before and after. Every write goes through DSH approval; leave anything unsafe to apply untouched and say why.';
}

/** One-line summary of the form, so the instruction carries the same choices the panel shows. */
function uiDesignArgs(form: UiDesignForm): [string, unknown][] {
  return [
    ['scope', form.scope],
    ['devices', form.devices],
    ['theme', form.theme],
    ['style', form.style],
    ['palette', form.palette],
  ];
}

/** Compose the UI-design instruction from the form. */
export function uiDesignPrompt(lang: Lang, form: UiDesignForm): string {
  const detail = args(uiDesignArgs(form));
  const requirement = form.requirement.trim();
  return lang === 'zh'
    ? `请用 QualLens 的 quallens_ui_design 工具，按这个需求生成一版鸿蒙风格的界面设计${detail}。需求：「${requirement}」。`
      + '先判断需求是否足够：缺关键信息时只问我一个问题（给出两三个选项）；够了就直接给出页面结构并调用一次工具，'
      + '不要输出 HTML/CSS/SVG，也不要重复调用。结果用简短中文说明页面、假设和下一步。'
    : `Use the QualLens quallens_ui_design tool to design a HarmonyOS-style screen for this requirement${detail}. Requirement: "${requirement}". `
      + 'First judge whether the requirement is enough: if key facts are missing, ask me one question with two or three options; '
      + 'otherwise give the page structure and call the tool once. Never output HTML/CSS/SVG and do not call it twice. '
      + 'Summarize the pages, assumptions and next step in two or three sentences.';
}

/** Compose the revision instruction: same design, one more version. */
export function uiDesignRevisePrompt(lang: Lang, designId: string, note: string): string {
  const change = note.trim();
  return lang === 'zh'
    ? `请用 QualLens 的 quallens_ui_design 继续修改设计 ${designId}（parentDesignId 传这个 id）：${change || '保持结构，只调整版式与信息层级'}。`
      + '只改我提到的部分，其余保持；不要输出 HTML/CSS/SVG。结果说明改了什么、版本号是多少。'
    : `Use the QualLens quallens_ui_design tool to revise design ${designId} (pass it as parentDesignId): ${change || 'keep the structure and refine layout and hierarchy'}. `
      + 'Change only what I asked for and leave the rest; never output HTML/CSS/SVG. Say what changed and which version it is.';
}

/** Compose the design-review instruction, optionally limited to pages. */
export function designReviewPrompt(lang: Lang, pages: string[], devices: string[]): string {
  return intro(lang, 'quallens_design_review', args([['pages', pages], ['devices', devices]]));
}

/** Compose the design-brief instruction: the model writes prose over the tool's evidence. */
export function designBriefPrompt(lang: Lang): string {
  return lang === 'zh'
    ? '请先运行 QualLens 的 quallens_design_review 工具获取最新设计审阅证据，然后基于该结果写一份可执行的设计简报：'
      + '1) 现状与页面/组件覆盖；2) 按 P0/P1 排序列出问题组与涉及页面；3) 颜色与深色模式缺口；'
      + '4) 三到五条整改建议，每条给出验证方式。只引用工具返回的证据，不要臆造；明确说明静态审阅不替代真机、读屏、对比度与字体缩放验证。'
    : 'First run the QualLens quallens_design_review tool for fresh evidence, then write an actionable design brief: '
      + '1) current page/component coverage; 2) issue groups ordered P0/P1 with affected pages; 3) color and dark-mode gaps; '
      + '4) three to five fixes, each with a verification step. Cite only evidence the tool returned, never invent it, and state that static review does not replace real-device, screen-reader, contrast or font-scale checks.';
}

/** Compose the poster-generation instruction from the assets form. */
export function assetsPosterPrompt(lang: Lang, form: AssetsForm): string {
  const shots = lines(form.shots);
  return intro(lang, 'quallens_assets', args([
    ['action', 'poster'],
    ['title', form.title.trim()],
    ['subtitle', form.subtitle.trim()],
    ['cta', form.cta.trim()],
    ['theme', form.theme],
    ['devices', form.devices],
    // An untouched locale field follows the DSH language instead of freezing
    // whichever language was active when the panel first mounted.
    ['locale', form.locale.trim() || (lang === 'zh' ? 'zh-CN' : 'en')],
    ['shots', shots],
    ['darkShots', lines(form.darkShots)],
    ['output', (form.output ?? '').trim()],
  ]));
}

/**
 * Compose the capture-first poster instruction.
 *
 * The panel deliberately does not ask the user for screenshots: the model
 * calls `quallens_device` capture first, then feeds the returned files into
 * `quallens_assets`. The device call keeps its DSH approval and PTY gate, so a
 * denied capture never becomes a silent poster run.
 */
export function assetsCapturePosterPrompt(lang: Lang, form: AssetsForm): string {
  const labels = lines(form.labels ?? '');
  const capture = args([
    ['action', 'capture'],
    ['device', (form.device ?? '').trim()],
    ['labels', labels],
    ['launch', form.launch !== false],
    ['reinstall', form.reinstall === true],
  ]);
  const poster = args([
    ['action', 'poster'],
    ['title', form.title.trim()],
    ['subtitle', form.subtitle.trim()],
    ['cta', form.cta.trim()],
    ['theme', form.theme],
    ['devices', form.devices],
    ['locale', form.locale.trim() || (lang === 'zh' ? 'zh-CN' : 'en')],
    ['output', (form.output ?? '').trim()],
  ]);
  return lang === 'zh'
    ? `请先用 QualLens 的 quallens_device 工具抓图${capture}。抓图返回后，把返回的 files 里的图片路径作为 shots，调用 quallens_assets 的 poster${poster}。`
      + '不要要求我提供截图；抓图需要批准时先停下来让我批准，批准后再继续。'
      + '如果抓图返回 incomplete 且缺口提到“应用启动后崩溃”“应用启动未完成”或“空白屏”，停止，不要生成海报；先让我在设备上处理隐私/权限弹窗，再用 --no-launch 重试。'
      + toolOnly(lang)
      + '结果用简短中文总结，并保留抓图目录、海报路径和缺口。'
    : `First use the QualLens quallens_device tool to capture screenshots${capture}. Then pass the returned file paths as shots to the QualLens quallens_assets poster action${poster}. `
      + 'Do not ask me to provide screenshots. If capture needs approval, stop and let me approve before continuing. '
      + 'If capture returns incomplete with a gap mentioning a post-launch crash, incomplete launch, or blank screen, stop and do not generate posters; ask me to handle the privacy/permission dialog on the device and retry with --no-launch. '
      + toolOnly(lang)
      + 'Summarize briefly and keep the capture directory, poster paths and gaps.';
}

/** Compose the poster-validation instruction from the assets form. */
export function assetsValidatePrompt(lang: Lang, form: AssetsForm): string {
  const shots = lines(form.shots);
  return intro(lang, 'quallens_assets', args([
    ['action', 'validate'],
    ['theme', form.theme],
    ['devices', form.devices],
    ['locale', form.locale.trim() || (lang === 'zh' ? 'zh-CN' : 'en')],
    ['shots', shots],
    ['darkShots', lines(form.darkShots)],
    // validate rejects output by design; sending it made the panel's validate
    // button fail as soon as the user filled the output directory.
  ]));
}

/**
 * Compose a device instruction; `action` is the tool's own action name.
 *
 * Only the fields that action actually reads are sent: handing `logs` tuning to
 * a `list` call invites the model to reason about parameters that do nothing.
 */
export function devicePrompt(lang: Lang, action: string, form: DeviceForm): string {
  const tail = Number.parseInt(form.tail, 10);
  const follow = Number.parseInt(form.follow, 10);
  const maxFaultLogs = Number.parseInt(form.maxFaultLogs, 10);
  const pairs: [string, unknown][] = [['action', action]];
  if (action === 'emulator_start' || action === 'emulator_stop') pairs.push(['name', form.name.trim()]);
  if (action === 'logs') {
    pairs.push(
      ['device', form.serial.trim()],
      ['bundle', form.bundle.trim()],
      ['level', form.level],
      ['tail', Number.isFinite(tail) ? tail : undefined],
      ['followSeconds', Number.isFinite(follow) ? follow : undefined],
    );
  }
  if (action === 'crash_analyze') pairs.push(['path', form.path.trim()]);
  if (action === 'crash_collect') {
    pairs.push(
      ['device', form.serial.trim()],
      ['bundle', form.bundle.trim()],
      ['maxFaultLogs', Number.isFinite(maxFaultLogs) ? maxFaultLogs : undefined],
    );
  }
  return intro(lang, 'quallens_device', args(pairs));
}

/** Compose the AppGallery precheck instruction from the section form. */
export function appGalleryPrompt(lang: Lang, form: AppGalleryForm): string {
  return intro(lang, 'quallens_appgallery', args([
    ['action', 'check'],
    ['metadata', form.metadata.trim()],
    ['privacyPolicy', form.privacyPolicy.trim()],
    ['screenshots', lines(form.screenshots)],
    ['artifact', form.artifact.trim()],
  ]));
}

/** Capture screenshots first, then run the same precheck with those paths. */
export function appGalleryCapturePrompt(lang: Lang, form: AppGalleryForm): string {
  const capture = args([
    ['action', 'capture'],
    ['device', (form.device ?? '').trim()],
    ['labels', lines(form.labels ?? '')],
    ['launch', form.launch !== false],
  ]);
  const check = args([
    ['action', 'check'],
    ['metadata', form.metadata.trim()],
    ['privacyPolicy', form.privacyPolicy.trim()],
    ['artifact', form.artifact.trim()],
  ]);
  return lang === 'zh'
    ? `请先用 QualLens 的 quallens_device 工具抓图${capture}。抓图返回后，把返回的 files 里的图片路径作为 screenshots，调用 quallens_appgallery 的 check${check}。`
      + '不要要求我提供截图；抓图需要批准时先停下来让我批准。'
      + '如果抓图返回 incomplete 且缺口提到“应用启动后崩溃”“应用启动未完成”或“空白屏”，停止，不要预检；先让我在设备上处理隐私/权限弹窗，再用 --no-launch 重试。'
      + toolOnly(lang)
      + '结果用简短中文总结，并保留抓图目录、报告路径和缺口。'
    : `First use the QualLens quallens_device tool to capture screenshots${capture}. Then pass the returned file paths as screenshots to the QualLens quallens_appgallery check action${check}. `
      + 'Do not ask me to provide screenshots. If capture needs approval, stop and let me approve first. '
      + 'If capture returns incomplete with a gap mentioning a post-launch crash, incomplete launch, or blank screen, stop and do not precheck; ask me to handle the device privacy/permission dialog and retry with --no-launch. '
      + toolOnly(lang)
      + 'Summarize briefly and keep the capture directory, report path and gaps.';
}

/** Compose the AppGallery rule-catalog instruction. */
export function appGalleryRulesPrompt(lang: Lang): string {
  return intro(lang, 'quallens_appgallery', args([['action', 'rules'], ['limit', 20]]));
}

/** Where a dispatch ended up, so the button can say so. */
export type DispatchOutcome = 'sent' | 'copied' | 'failed';

/** A dispatch result with the short reason a failure shows beside the label. */
export interface DispatchResult {
  outcome: DispatchOutcome;
  reason?: string;
}

/**
 * Hand one instruction to the session's model, or copy it when that is impossible.
 * @param ctx - client plugin context carrying the session controller.
 * @param sessionId - the session whose model should run the tool.
 * @param text - the composed instruction.
 * @param t - translate function for the clipboard fallback path.
 * @returns what actually happened.
 */
export async function dispatch(
  ctx: any, sessionId: string | undefined, text: string, t: Translate,
): Promise<DispatchResult> {
  let reason: string | undefined;
  if (sessionId) {
    try {
      const sessions = ctx?.sessions;
      if (sessions && typeof sessions.using === 'function') {
        // `using` takes a bare Session id: an object is read as a subagent
        // address, which would route the prompt through the child gateway.
        const accepted = await sessions.using(sessionId, { source: 'controllerOperation' }, async (ref: any) =>
          ref.binding.session.prompt([{ type: 'text', text }], 'queue'));
        if (accepted && accepted.ok === false) {
          const failure = accepted.error;
          reason = String(failure?.message ?? failure?.code ?? 'prompt-rejected').slice(0, 160);
        } else {
          return { outcome: 'sent' };
        }
      } else {
        reason = 'session-controller-unavailable';
      }
    } catch (error) {
      // The clipboard fallback keeps the click useful, but a silent failure
      // would hide a broken host binding from whoever debugs this next.
      reason = String((error as any)?.message ?? error ?? 'dispatch-failed').slice(0, 160);
      try { (globalThis as any)?.console?.warn?.('[quallens] dispatch fell back to clipboard:', error); } catch { /* no console */ }
    }
  } else {
    reason = 'no-session';
  }
  try {
    await (globalThis as any)?.navigator?.clipboard?.writeText?.(text);
    return { outcome: 'copied', ...(reason ? { reason } : {}) };
  } catch { return { outcome: 'failed', ...(reason ? { reason } : {}) }; }
}
