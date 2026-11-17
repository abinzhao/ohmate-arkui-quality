/**
 * System surfaces that block automated UI input on a fresh device.
 *
 * The first time an app focuses a text field, HarmonyOS shows the input-method
 * privacy dialog and, afterwards, a keyboard layout wizard. Neither is an app
 * defect, but both replace the target node, so a walkthrough must report them
 * explicitly instead of timing out on a missing input id.
 */
export function systemBlockers(nodes) {
  const list = Array.isArray(nodes) ? nodes : [];
  const blockers = [];
  if (list.some(node => typeof node?.id === 'string' && node.id.startsWith('Paf.Permission.')))
    blockers.push('输入法隐私授权（Paf.Permission.*）');
  if (list.some(node => node?.text === '请选择中文键盘布局'))
    blockers.push('输入法键盘布局向导');
  return blockers;
}

/** Shape of the blocked report so a run records why it stopped, not a bare timeout. */
export function consentBlock(stage, blockers) {
  return {
    status: 'blocked',
    blocked: { stage, blockers,
      hint: '设备首次唤起输入法需要人工同意隐私授权并完成键盘布局；在设备上处理一次后重跑' },
    step: { id: 'system-consent-required', status: 'blocked', observed: { stage, blockers } }
  };
}
