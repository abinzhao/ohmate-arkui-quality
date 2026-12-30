import { bundleManager, common } from '@kit.AbilityKit';
import lazy { batteryInfo, deviceInfo, pasteboard } from '@kit.BasicServicesKit';
import { display } from '@kit.ArkUI';
import { i18n } from '@kit.LocalizationKit';
import lazy { hidebug } from '@kit.PerformanceAnalysisKit';
import lazy { connection } from '@kit.NetworkKit';
import { process } from '@kit.ArkTS';
import { collectRuntimeEnvironment, validateEnvironmentAllowlist, EnvironmentValue } from './EnvironmentInfo';
import { redact } from './EventStore';
import { SessionIdentity } from './SessionJournal';
import { capabilityMatrix, CapabilityProbes, CapabilityRow } from './RuntimeCapabilities';
import { errorText } from './RuntimeTypes';

export interface InfoField { label: string; value: string; source: string }
export class RuntimeInfoSnapshot {
  timestamp: number = 0;
  fields: InfoField[] = [];
  missing: string[] = ['设备与应用信息尚未采集'];
}
export class RuntimeInfo {
  private context: common.UIAbilityContext;
  private identity: SessionIdentity;
  private environmentAllowlist: string[];
  constructor(context: common.UIAbilityContext, identity: SessionIdentity, environmentAllowlist: string[] = []) {
    validateEnvironmentAllowlist(environmentAllowlist);
    this.environmentAllowlist = environmentAllowlist.slice();
    this.context = context; this.identity = identity;
  }
  async capture(networkPermission: boolean = false, probes: CapabilityProbes = {}): Promise<RuntimeInfoSnapshot> {
    const info = new RuntimeInfoSnapshot(); info.timestamp = Date.now(); info.missing = [];
    this.add(info, '构建', this.identity.build, '宿主 BuildProfile');
    this.add(info, '会话启动', new Date(this.identity.startedAt).toISOString(), '宿主初始化时间');
    this.add(info, '作用域', this.identity.module + ' · 单HAP / 当前进程主线程', '接入契约');
    this.add(info, '型号', deviceInfo.productModel, 'deviceInfo');
    this.add(info, '系统版本', deviceInfo.osFullName, 'deviceInfo');
    this.add(info, 'ABI', deviceInfo.abiList, 'deviceInfo');
    this.add(info, '电量', batteryInfo.batterySOC + '%', 'batteryInfo');
    this.add(info, '语言', i18n.System.getSystemLanguage(), 'i18n.System');
    this.add(info, '地区', i18n.System.getSystemRegion(), 'i18n.System');
    this.add(info, '时区', i18n.getTimeZone().getID(), 'i18n');
    this.add(info, '字体缩放', String(this.context.config.fontSizeScale ?? 1), 'UIAbilityContext.config');
    try {
      const screen = display.getDefaultDisplaySync();
      this.add(info, '系统默认屏', screen.width + ' × ' + screen.height + ' px', 'display');
      this.add(info, '系统默认屏密度', String(screen.densityPixels), 'display.densityPixels');
    } catch (error) { info.missing.push('屏幕: ' + errorText(error as Error)); }
    try {
      const totalMemKiB = Number(hidebug.getSystemMemInfo().totalMem);
      if (!Number.isFinite(totalMemKiB) || totalMemKiB <= 0) { throw new Error('INVALID_MEMORY'); }
      this.add(info, '系统总内存', (totalMemKiB / 1024 / 1024).toFixed(1) + ' GiB', 'HiDebug KiB→GiB');
    } catch (error) { info.missing.push('系统内存: ' + errorText(error as Error)); }
    try {
      const api = deviceInfo.sdkApiVersion;
      if (!canIUse('SystemCapability.HiviewDFX.HiProfiler.HiDebug')) {
        probes.cpu = false; probes.memory = false; probes.trace = false;
      }
      if (!canIUse('SystemCapability.HiviewDFX.HiChecker')) { probes.leakWatcher = false; }
      if (api >= 21) {
        try {
          const self = await bundleManager.getBundleInfoForSelf(bundleManager.BundleFlag.GET_BUNDLE_INFO_WITH_HAP_MODULE |
            bundleManager.BundleFlag.GET_BUNDLE_INFO_WITH_EXTENSION_ABILITY);
          const declared = self.hapModulesInfo.some((mod: bundleManager.HapModuleInfo) =>
            mod.extensionAbilitiesInfo?.some((ext: bundleManager.ExtensionAbilityInfo) =>
              ext.extensionAbilityType === bundleManager.ExtensionAbilityType.FAULT_LOG));
          if (!declared) { probes.faultLog = false; }
          else if (!probes.faultLog) { info.missing.push('FaultLog 扩展已声明，实际投递待检测'); }
        } catch (error) { info.missing.push('FaultLog 声明: ' + errorText(error as Error)); }
      }
      const capabilities = capabilityMatrix(api, probes);
      capabilities.forEach((row: CapabilityRow) => {
        this.add(info, row.label, row.value, row.source);
        if (row.note) { info.missing.push(row.label + ': ' + row.note); }
      });
    } catch (error) { info.missing.push('能力矩阵: ' + errorText(error as Error)); }
    try {
      const bundle = await bundleManager.getBundleInfoForSelf(bundleManager.BundleFlag.GET_BUNDLE_INFO_WITH_HAP_MODULE);
      this.add(info, '包名', bundle.name, 'BundleInfo');
      this.add(info, '版本', bundle.versionName + ' (' + bundle.versionCode + ')', 'BundleInfo');
      this.add(info, 'HAP模块', bundle.hapModulesInfo.map((module: bundleManager.HapModuleInfo) => module.name).join(', '), 'BundleInfo');
      if (bundle.name !== this.identity.bundle) { info.missing.push('宿主传入包身份与系统包名不符'); }
    } catch (error) { info.missing.push('应用信息: ' + errorText(error as Error)); }
    if (networkPermission) {
      try {
        const net = await connection.getDefaultNet();
        if (net.netId === 0) { this.add(info, '网络', '离线', 'connection'); }
        else {
          const capabilities = await connection.getNetCapabilities(net);
          this.add(info, '网络', capabilities.bearerTypes.map((type: connection.NetBearType) => {
            if (type === connection.NetBearType.BEARER_WIFI) { return 'Wi-Fi'; }
            if (type === connection.NetBearType.BEARER_CELLULAR) { return '蜂窝'; }
            if (type === connection.NetBearType.BEARER_ETHERNET) { return '以太网'; }
            return 'bearer-' + type;
          }).join(', '), 'connection');
        }
      } catch (error) { info.missing.push('网络: ' + errorText(error as Error)); }
    } else { info.missing.push('未声明 GET_NETWORK_INFO 授权；网络类型未知'); }
    if (!this.environmentAllowlist.length) {
      info.missing.push('系统环境变量允许列表为空；未读取进程环境');
    } else {
      const manager = new process.ProcessManager();
      const environment = collectRuntimeEnvironment(this.environmentAllowlist,
        (name: string): string | undefined => manager.getEnvironmentVar(name));
      environment.entries.forEach((entry: EnvironmentValue) => {
        this.add(info, '环境变量 ' + entry.key, entry.value, 'ProcessManager · 宿主允许列表');
      });
      info.missing.push(...environment.missing);
    }
    info.missing = info.missing.map((text: string) => redact(text));
    return info;
  }
  private add(info: RuntimeInfoSnapshot, label: string, value: string, source: string): void {
    info.fields.push({ label: label, value: redact(value).slice(0, 1024), source: source });
  }
  static windowField(displayId: number | undefined): InfoField {
    let value: string = '—';
    try {
      if (displayId === undefined) { throw new Error('DISPLAY_UNKNOWN'); }
      const screen = display.getDisplayByIdSync(displayId);
      value = screen.width + ' × ' + screen.height + ' px · ' + screen.densityPixels + ' density · ID ' + displayId;
    } catch (_) { /* 显示设备已移除时保留未知。 */ }
    return { label: '当前窗口所在屏', value: value, source: 'display.getDisplayByIdSync' };
  }
  template(info: RuntimeInfoSnapshot): string {
    return 'QualLens 问题信息\n' + info.fields.map((field: InfoField) =>
      field.label + ': ' + field.value + ' [' + field.source + ']').join('\n') +
      '\n未取得信息:\n' + info.missing.join('\n');
  }
  async copy(info: RuntimeInfoSnapshot): Promise<void> {
    await pasteboard.getSystemPasteboard().setData(pasteboard.createData(pasteboard.MIMETYPE_TEXT_PLAIN, this.template(info)));
  }
}
