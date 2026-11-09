/** Host-owned interfaces avoid static HAR imports in the production dependency graph. */
export const startupTemplate = `import { common } from '@kit.AbilityKit';
import { UIContext, window } from '@kit.ArkUI';
import { bundleManager } from '@kit.AbilityKit';

interface QualLensRuntime {
  dispose(): Promise<void>;
}
interface QualLensOverlay { handleBack(): boolean; dispose(): void }
interface QualLensEnvironment { id: string; label: string; values: QualLensValue[] }
interface QualLensValue { key: string; value: string | number | boolean }
interface QualLensFlag {
  key: string; label: string; defaultValue: string | number | boolean;
  effect: 'hot' | 'restart' | 'next-launch';
}
interface QualLensOptions {
  scope: string; buildMode: string; buildId: string; allowed: boolean; startedAt: number;
  defaultEnvironment: string; environments: QualLensEnvironment[]; flags: QualLensFlag[];
}
interface QualLensOverlayOptions {
  windowId: string; rootId: string; hiddenPages: string[]; activationEntry: boolean;
}
export interface QualLensKitModule {
  createDebugKit(context: common.UIAbilityContext, options: QualLensOptions): Promise<QualLensRuntime | undefined>;
  attachDebugOverlay(runtime: QualLensRuntime, ui: UIContext, context: common.UIAbilityContext,
    options: QualLensOverlayOptions): Promise<QualLensOverlay>;
}

// Each page owns its pending load. Leaving before import/attach completes still releases the runtime.
export class QualLensStartup {
  private runtime: QualLensRuntime | undefined;
  private overlay: QualLensOverlay | undefined;
  private disposed: boolean = false;
  private setup: Promise<void> = Promise.resolve();
  private cleanup: Promise<void> | undefined;
  private ui: UIContext;
  private scope: string;
  private rootId: string;
  constructor(ui: UIContext, scope: string, rootId: string) {
    this.ui = ui; this.scope = scope; this.rootId = rootId;
  }
  start(loading: Promise<QualLensKitModule>): void {
    this.setup = this.initialize(loading).catch((error: Error) => {
      console.error('QualLens startup failed: ' + error.message);
      return this.release();
    });
  }
  private async initialize(loading: Promise<QualLensKitModule>): Promise<void> {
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
