import type { AppGalleryAnalysis } from './appgallery-analysis.js';

interface CallSite { file: string; api: string; start: number; end: number; startup: boolean }

/** AST-level feature and timing checks. All results remain candidates unless the source proves a configuration fact. */
export function checkAppGalleryDataFlow(a: AppGalleryAnalysis) {
  const calls: CallSite[] = [];
  for (const { snapshot, ast } of a.ast.sources) {
    const imports = a.ast.imports(ast), k = a.ast.parser!.SyntaxKind;
    a.ast.walk(ast, node => {
      if (node.kind !== k.CallExpression) return;
      const api = a.ast.api(node, imports);
      if (!api) return;
      let parent = node.parent, startup = false;
      while (parent) {
        if (['onCreate', 'aboutToAppear', 'onWindowStageCreate'].includes(parent.name?.text)) startup = true;
        parent = parent.parent;
      }
      calls.push({ file: snapshot.file, api, start: node.getStart(), end: node.getEnd(), startup });
    });
  }
  const sensitive = calls.filter(call => /LocationKit|CameraKit|deviceInfo|identifier|requestPermissions|requestPermissionsFromUser/i.test(call.api));
  const sensitiveRefs = [...new Set(sensitive.map(call => call.file))].flatMap(file => {
    const snapshot = a.ast.files.find(item => item.file === file);
    return snapshot ? [a.ref(snapshot)] : [];
  });
  const consentText = /隐私政策|隐私协议|用户协议|隐私声明|同意/.test(a.corpus());
  if (sensitive.length) {
    if (consentText) a.checked('AG-PR-01:consent-gate', sensitiveRefs, false,
      '发现敏感能力调用，并在当前工程文本中找到隐私/同意提示；实际调用顺序和 SDK 行为仍需设备核验');
    else a.needed('AG-PR-01:consent-gate', sensitiveRefs,
      '发现敏感能力调用，但未找到隐私政策/同意提示文本；不能证明调用发生在用户同意后',
      '在首次启动和对应业务场景中提供明确同意，并用运行日志核对敏感调用时序');
  }
  for (const call of sensitive.filter(item => item.startup)) {
    const snapshot = a.ast.files.find(item => item.file === call.file);
    if (!snapshot) continue;
    a.add('AG-PR-01:startup-call', snapshot,
      `启动生命周期发现敏感能力调用 ${call.api}；同意前后的实际时序需设备核验`, 'heuristic', { start: call.start, end: call.end });
    if (/requestPermissions|requestPermissionsFromUser/i.test(call.api))
      a.add('AG-PR-08:startup-request', snapshot,
        `启动路径发现权限请求 ${call.api}；拒绝后重启是否重复弹窗需设备核验`, 'heuristic', { start: call.start, end: call.end });
  }
  const autoUpdate = calls.filter(call =>
    /\b(?:bundleManager|installer|updateManager)\b|installPackage|installBundle|installHap|requestUpdate|autoUpdate/i.test(call.api));
  if (autoUpdate.length) {
    const snapshot = a.ast.files.find(item => item.file === autoUpdate[0].file);
    if (snapshot) a.add('AG-FL-08:auto-update', snapshot,
      `发现应用更新/安装能力调用 ${autoUpdate[0].api}；需核对是否绕过华为应用市场自动更新`, 'heuristic',
      { start: autoUpdate[0].start, end: autoUpdate[0].end });
  }
}
