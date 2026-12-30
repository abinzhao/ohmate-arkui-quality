/**
 * Debug Kit 新增系统能力的 API 门控矩阵。
 * 纯函数模块不依赖宿主 API，便于在 Node 回归与真实 ArkTS 运行时共用同一判定。
 */
export type CapabilityStatus = 'available' | 'unavailable' | 'unverified' | 'not-applicable';
export type CapabilityProbe = boolean | string | undefined;
export type CapabilityLevel = number | string | undefined;

export interface CapabilityRow {
  id: string;
  label: string;
  value: string;
  status: CapabilityStatus;
  source: string;
  minApi: number;
  note?: string;
}

export interface CapabilityProbes {
  cpu?: CapabilityProbe;
  memory?: CapabilityProbe;
  trace?: CapabilityProbe;
  leakWatcher?: CapabilityProbe;
  faultLog?: CapabilityProbe;
  resourceEvents?: CapabilityProbe;
}

interface CapabilityDefinition {
  id: string;
  label: string;
  minApi: number;
  source: string;
}

const DEFINITIONS: CapabilityDefinition[] = [
  { id: 'hidbg-cpu', label: 'HiDebug CPU 采样', minApi: 9, source: 'hidebug.getCpuUsage (API 9+)' },
  { id: 'hidbg-memory', label: 'HiDebug 内存采样', minApi: 12, source: 'hidebug.getAppVMMemoryInfo / getPss (API 12+)' },
  { id: 'hidbg-trace', label: 'HiDebug Trace 采集', minApi: 12, source: 'hidebug.startAppTraceCapture (API 12+)' },
  { id: 'leak-watcher', label: 'JS 泄漏监听', minApi: 20, source: 'jsLeakWatcher.enableLeakWatcher (API 20+)' },
  { id: 'faultlog-extension', label: 'FaultLog 延迟扩展', minApi: 21, source: 'FaultLogExtensionAbility (API 21+)' },
  { id: 'resource-events', label: '资源事件记录', minApi: 20, source: 'DebugRuntime.resourceEvents（调试构建，API 20+）' }
];

function probeFor(id: string, probes: CapabilityProbes): CapabilityProbe {
  if (id === 'hidbg-cpu') { return probes.cpu; }
  if (id === 'hidbg-memory') { return probes.memory; }
  if (id === 'hidbg-trace') { return probes.trace; }
  if (id === 'leak-watcher') { return probes.leakWatcher; }
  if (id === 'faultlog-extension') { return probes.faultLog; }
  return probes.resourceEvents;
}

function makeRow(definition: CapabilityDefinition, value: string, status: CapabilityStatus,
  note?: string): CapabilityRow {
  const row: CapabilityRow = {
    id: definition.id,
    label: definition.label,
    value: value,
    status: status,
    source: definition.source,
    minApi: definition.minApi
  };
  if (note !== undefined) {
    row.note = note;
  }
  return row;
}

export function normalizeApiLevel(value: CapabilityLevel): number {
  const level = typeof value === 'number' ? value : typeof value === 'string' ? Number(value) : NaN;
  return Number.isSafeInteger(level) && level > 0 ? level : 0;
}

export function canUseLeakWatcher(apiLevel: CapabilityLevel): boolean {
  return normalizeApiLevel(apiLevel) >= 20;
}

export function capabilityMatrix(apiLevel: CapabilityLevel, probes: CapabilityProbes = {}): CapabilityRow[] {
  const api = normalizeApiLevel(apiLevel);
  return DEFINITIONS.map((definition: CapabilityDefinition): CapabilityRow => {
    if (!api || api < definition.minApi) {
      return makeRow(definition, '—', 'unavailable',
        '需要 API ' + definition.minApi + '+；当前 API ' + (api > 0 ? String(api) : '未知') + '，未接入该能力');
    }
    const probe = probeFor(definition.id, probes);
    if (probe === false) {
      return makeRow(definition, '—', 'unavailable',
        '当前设备、构建或无权限未接入该能力；缺失值以“—”显示');
    }
    if (probe === undefined || typeof probe === 'string' && !probe.trim()) {
      return makeRow(definition, '待检测', 'unverified', '版本允许；尚无本设备采样或宿主接入证据');
    }
    const value = typeof probe === 'string' && probe.trim() ? probe.trim() : '可用';
    return makeRow(definition, value, 'available');
  });
}
