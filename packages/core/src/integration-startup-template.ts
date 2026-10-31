/** Host-owned interfaces avoid static HAR imports in the production dependency graph. */
export const startupTemplate = `import { common } from '@kit.AbilityKit';
import { UIContext, window } from '@kit.ArkUI';
import { bundleManager } from '@kit.AbilityKit';

interface OhmateRuntime {
  dispose(): Promise<void>;
}
interface OhmateOverlay { handleBack(): boolean; dispose(): void }
interface OhmateEnvironment { id: string; label: string; values: OhmateValue[] }
interface OhmateValue { key: string; value: string | number | boolean }
interface OhmateFlag {
  key: string; label: string; defaultValue: string | number | boolean;
  effect: 'hot' | 'restart' | 'next-launch';
}
interface OhmateOptions {
  scope: string; buildMode: string; buildId: string; allowed: boolean; startedAt: number;
  defaultEnvironment: string; environments: OhmateEnvironment[]; flags: OhmateFlag[];
}
interface OhmateOverlayOptions {
  windowId: string; rootId: string; hiddenPages: string[]; activationEntry: boolean;
}
export interface OhmateKitModule {
  createDebugKit(context: common.UIAbilityContext, options: OhmateOptions): Promise<OhmateRuntime | undefined>;
  attachDebugOverlay(runtime: OhmateRuntime, ui: UIContext, context: common.UIAbilityContext,
    options: OhmateOverlayOptions): Promise<OhmateOverlay>;
}

// Each page owns its pending load. Leaving before import/attach completes still releases the runtime.
export class OhmateStartup {
  private runtime: OhmateRuntime | undefined;
  private overlay: OhmateOverlay | undefined;
  private disposed: boolean = false;
  private setup: Promise<void> = Promise.resolve();
  private cleanup: Promise<void> | undefined;
  private ui: UIContext;
  private scope: string;
  private rootId: string;
  constructor(ui: UIContext, scope: string, rootId: string) {
    this.ui = ui; this.scope = scope; this.rootId = rootId;
  }
  start(loading: Promise<OhmateKitModule>): void {
    this.setup = this.initialize(loading).catch((error: Error) => {
      console.error('OHMate startup failed: ' + error.message);
      return this.release();
    });
  }
  private async initialize(loading: Promise<OhmateKitModule>): Promise<void> {
    const kit = await loading;
    if (this.disposed) { return; }
    const context = this.ui.getHostContext() as common.UIAbilityContext;
    const hostWindow = await window.getLastWindow(context);
    const bundle = await bundleManager.getBundleInfoForSelf(bundleManager.BundleFlag.GET_BUNDLE_INFO_DEFAULT);
    if (this.disposed) { return; }
    this.runtime = await kit.createDebugKit(context, {
      scope: this.scope, buildMode: 'debug', buildId: bundle.versionName + '-' +
        bundle.versionCode.toString(), allowed: true, startedAt: Date.now(),
      defaultEnvironment: 'local', environments: [{ id: 'local', label: 'Local', values: [] }], flags: []
    });
    if (!this.runtime || this.disposed) { return; }
    this.overlay = await kit.attachDebugOverlay(this.runtime, this.ui, context, {
      windowId: 'window-' + hostWindow.getWindowProperties().id.toString(), rootId: this.rootId,
      hiddenPages: [], activationEntry: true
    });
  }
  back(): boolean { return this.overlay?.handleBack() ?? false; }
  dispose(): Promise<void> {
    this.disposed = true;
    if (!this.cleanup) {
      this.cleanup = this.setup.then(() => this.release());
    }
    return this.cleanup;
  }
  private async release(): Promise<void> {
    const overlay = this.overlay, runtime = this.runtime;
    this.overlay = undefined; this.runtime = undefined;
    try { overlay?.dispose(); } finally { await runtime?.dispose(); }
  }
}
`;
