import { afterAll, beforeAll, describe, it, expect } from '@ohos/hypium';
import { common, Want } from '@kit.AbilityKit';
import { display, UIContext, window } from '@kit.ArkUI';
import { abilityDelegatorRegistry } from '@kit.TestKit';
import { ComponentInspector, ComponentTree, EventStore, StateRegistry } from '../../../../Index';
import { DesignProbe, DesignSnapshot } from '../../../main/ets/DesignProbe';
import WindowDesignTestAbility, {
  WINDOW_DESIGN_CHILD, WINDOW_DESIGN_PAGE
} from '../testability/WindowDesignTestAbility';

function field(snapshot: DesignSnapshot, label: string): string | undefined {
  return snapshot.fields.find(item => item.label === label)?.value;
}

async function waitFor(label: string, condition: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 50; attempt++) {
    if (condition()) { return; }
    await new Promise<void>(resolve => { setTimeout(() => resolve(), 100); });
  }
  throw new Error('窗口夹具未就绪：' + label);
}

function tree(ui: UIContext, pane: string): ComponentTree {
  const rootId = 'ql-design-window-root-' + pane;
  const events = new EventStore('qd11-' + pane);
  const inspector = new ComponentInspector(ui, pane, rootId, events, new StateRegistry(events), () => {});
  inspector.setActive(true);
  try {
    const result = inspector.snapshot('fast');
    expect(result.nodes.some(node => node.componentId === rootId)).assertTrue();
    expect(result.nodes.every(node => node.windowId === pane)).assertTrue();
    return result;
  } finally { inspector.setActive(false); }
}

function hasKeyboard(host: window.Window): boolean {
  const area = host.getWindowAvoidArea(window.AvoidAreaType.TYPE_KEYBOARD);
  return [area.topRect, area.leftRect, area.rightRect, area.bottomRect].some(rect => rect.width > 0 && rect.height > 0);
}

async function capture(probe: DesignProbe, host: window.Window, context: common.UIAbilityContext,
  ui: UIContext, pane: string): Promise<DesignSnapshot> {
  const components = tree(ui, pane);
  const snapshot = await probe.capture(context, ui, components);
  const props = host.getWindowProperties();
  const width = Math.round(ui.px2vp(props.windowRect.width) * 10) / 10;
  const height = Math.round(ui.px2vp(props.windowRect.height) * 10) / 10;
  expect(field(snapshot, '窗口标识')).assertEqual(String(props.id));
  expect(field(snapshot, '窗口尺寸')).assertEqual(width + ' vp × ' + height + ' vp');
  expect(field(snapshot, '组件快照')?.startsWith(String(components.nodes.length) + ' 节点') === true).assertTrue();
  return snapshot;
}

interface WindowPair {
  a: window.Window;
  b: window.Window;
  context: common.UIAbilityContext;
  probeA: DesignProbe;
  probeB: DesignProbe;
  firstB: DesignSnapshot;
  closeChild: () => Promise<void>;
}

function trace(message: string): void {
  abilityDelegatorRegistry.getAbilityDelegator().printSync('QD-11 ' + message);
}

async function startMainWindow(): Promise<void> {
  const delegator = abilityDelegatorRegistry.getAbilityDelegator();
  const want: Want = {
    bundleName: delegator.getAppContext().applicationInfo.name,
    moduleName: 'debugkit_test',
    abilityName: 'WindowDesignTestAbility'
  };
  await delegator.startAbility(want);
  await waitFor('A 已装载', () => WindowDesignTestAbility.stage !== undefined);
}

async function withWindowPair(forKeyboard: boolean, verify: (pair: WindowPair) => Promise<void>): Promise<void> {
  const stage = WindowDesignTestAbility.stage;
  const context = WindowDesignTestAbility.currentContext;
  if (!stage || !context) { throw new Error('测试窗口 A 缺少原生上下文'); }
  const a = stage.getMainWindowSync();
  const uiA = a.getUIContext();
  const probeA = new DesignProbe();
  await waitFor('A 已获得焦点和组件树', () => a.isFocused() && !!uiA.getFrameNodeById('ql-design-window-root-A'));
  const firstA = await capture(probeA, a, context, uiA, 'A');
  trace('A：' + field(firstA, '窗口标识') + '，' + field(firstA, '窗口尺寸'));
  const props = a.getWindowProperties();
  const rect = props.windowRect;
  const free = a.isInFreeWindowMode();
  // 非自由悬浮子窗只有与主窗同位同尺寸时，系统才提供键盘避让。
  const sameRect = forKeyboard && (!free || a.getWindowStatus() !== window.WindowStatusType.FLOATING);
  const width = sameRect ? rect.width : Math.round(rect.width * 0.6);
  const height = sameRect ? rect.height : Math.round(rect.height * 0.6);
  const b = await stage.createSubWindow(WINDOW_DESIGN_CHILD);
  let closed = false;
  const closeChild = async (): Promise<void> => {
    if (!closed) {
      await b.destroyWindow();
      closed = true;
    }
  };
  try {
    await b.resize(width, height);
    const left = (free ? rect.left : 0) + Math.round((rect.width - width) / 2);
    let top = (free ? rect.top : 0) + rect.height - height;
    if (forKeyboard && !sameRect) {
      // 自由窗允许伸出主窗，让 B 到达所属屏幕下缘，覆盖固定键盘进入的区域。
      const area = await display.getDisplayByIdSync(props.displayId).getAvailableArea();
      top = area.top + area.height - height;
    }
    await b.moveWindowTo(left, top);
    await b.setUIContent(WINDOW_DESIGN_PAGE);
    await b.showWindow();
    const uiB = b.getUIContext();
    await waitFor('B 已置顶并获得焦点', () =>
      b.isFocused() && !a.isFocused() && !!uiB.getFrameNodeById('ql-design-window-root-B'));
    const topWindow = await window.getLastWindow(context);
    expect(topWindow.getWindowProperties().id).assertEqual(b.getWindowProperties().id);
    const afterFocusA = await capture(probeA, a, context, uiA, 'A');
    const probeB = new DesignProbe();
    const firstB = await capture(probeB, b, context, uiB, 'B');
    expect(field(afterFocusA, '窗口标识')).assertEqual(field(firstA, '窗口标识'));
    expect(field(firstB, '窗口标识') !== field(afterFocusA, '窗口标识')).assertTrue();
    if (!sameRect) {
      expect(field(firstB, '窗口尺寸') !== field(afterFocusA, '窗口尺寸')).assertTrue();
    }
    trace('B 已置顶：' + field(firstB, '窗口标识') + '，' + field(firstB, '窗口尺寸'));
    await verify({ a, b, context, probeA, probeB, firstB, closeChild });
  } finally { await closeChild(); }
}

async function verifyClose(pair: WindowPair): Promise<void> {
  const uiB = pair.b.getUIContext();
  const closingTree = tree(uiB, 'B');
  expect(pair.b.isFocused()).assertTrue();
  await pair.closeChild();
  const closedB = await pair.probeB.capture(pair.context, uiB, closingTree);
  expect(field(closedB, '窗口标识') === undefined).assertTrue();
  expect(field(closedB, '窗口尺寸') === undefined).assertTrue();
  expect(closedB.missing.some(item => item.startsWith('窗口:'))).assertTrue();
  await capture(pair.probeA, pair.a, pair.context, pair.a.getUIContext(), 'A');
  trace('B 关闭后返回窗口缺证，A 仍可采样');
  await waitFor('B 已关闭并返回 A 焦点', () => pair.a.isFocused());
  trace('A 自动恢复焦点');
}

export default function designWindowTest(): void {
  describe('DesignWindowTest', () => {
    beforeAll(startMainWindow);
    afterAll(async () => {
      await WindowDesignTestAbility.currentContext?.terminateSelf();
    });

    it('returnsFocusAndReportsMissingWindowAfterChildCloses', 0, async () => {
      // 独立验证原生关窗回焦，防止系统输入法首次使用的独立窗口抢焦后掩盖结果。
      await withWindowPair(false, verifyClose);
    });

    it('readsFixedKeyboardAvoidanceFromFocusedChild', 0, async () => {
      await withWindowPair(true, async (pair: WindowPair) => {
        const uiB = pair.b.getUIContext();
        expect(hasKeyboard(pair.b)).assertFalse();
        const inputId = 'ql-design-window-input-B';
        const rect = uiB.getComponentUtils().getRectangleById(inputId);
        if (rect.size.width > 0 && rect.size.height > 0) {
          const x = Math.round(rect.screenOffset.x + rect.size.width / 2);
          const y = Math.round(rect.screenOffset.y + rect.size.height / 2);
          trace('B 输入框中心：' + x + ',' + y);
        }
        uiB.getFocusController().requestFocus(inputId);
        await waitFor('B 的固定软键盘避让区已出现', () => hasKeyboard(pair.b));
        const openedB = await capture(pair.probeB, pair.b, pair.context, uiB, 'B');
        const before = field(pair.firstB, '键盘避让');
        const opened = field(openedB, '键盘避让');
        expect(before !== undefined && opened !== undefined && opened !== before).assertTrue();
        await capture(pair.probeA, pair.a, pair.context, pair.a.getUIContext(), 'A');
        uiB.getFocusController().clearFocus();
        await waitFor('B 的固定软键盘已收起', () => !hasKeyboard(pair.b));
        const afterB = await capture(pair.probeB, pair.b, pair.context, uiB, 'B');
        expect(field(afterB, '键盘避让')).assertEqual(before);
        trace('B 键盘避让：' + before + ' → ' + opened + ' → ' + field(afterB, '键盘避让'));
        await verifyClose(pair);
      });
    });
  });
}
