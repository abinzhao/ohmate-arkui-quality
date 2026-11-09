import {
  ConfigSnapshot, NetworkRecord, RuntimeEvent, StorageDescriptor, bounded, byteLength, errorText, validId
} from './RuntimeTypes';
import { redact } from './EventStore';

export type ExtensionPermission =
  'config' | 'logs' | 'network' | 'storage' | 'performance' | 'record';

export interface ExtensionAction {
  id: string;
  label: string;
  danger?: boolean;
  primary?: boolean;
  confirm?: string;
}

export interface ExtensionField {
  key: string;
  label: string;
  value: string;
  kind?: 'text' | 'code';
}

export interface ExtensionRow {
  key: string;
  value: string;
  type?: string;
}

export interface ExtensionSection {
  id: string;
  title: string;
  kind: 'status' | 'fields' | 'table' | 'code' | 'json' | 'notice' | 'actions';
  text?: string;
  fields?: ExtensionField[];
  columns?: string[];
  rows?: ExtensionRow[];
  actions?: ExtensionAction[];
  collapsed?: boolean;
}

export class ExtensionSnapshot {
  status: string = 'ready';
  subtitle: string = '';
  sections: ExtensionSection[] = [];
  updatedAt: number = 0;
}

export interface ExtensionContext {
  config(): ConfigSnapshot;
  logs(limit: number): RuntimeEvent[];
  network(limit: number): NetworkRecord[];
  storage(): StorageDescriptor[];
  performance(): string;
  record(text: string): void;
}

export interface PanelExtension {
  id: string;
  version: number;
  title: string;
  subtitle: string;
  symbol?: Resource;
  group: 'request' | 'observe' | 'tools' | 'custom';
  order: number;
  permissions: ExtensionPermission[];
  initialize?(context: ExtensionContext): Promise<void>;
  snapshot?(): Promise<ExtensionSnapshot>;
  action?(actionId: string, payload: string): Promise<ExtensionSnapshot | void>;
  /** 宿主自定义 ArkUI Builder；由面板固定容器承载，Kit 不约束其内部结构。 */
  render?: WrappedBuilder<[]>;
  dispose?(): Promise<void>;
}

export class ExtensionDescriptor {
  id: string = '';
  title: string = '';
  subtitle: string = '';
  symbol: Resource | undefined = undefined;
  group: string = 'custom';
  order: number = 0;
  permissions: string[] = [];
  status: string = 'registered';
  error: string = '';
  customUi: boolean = false;
}

export interface ExtensionDataSources {
  config(): ConfigSnapshot;
  logs(limit: number): RuntimeEvent[];
  network(limit: number): NetworkRecord[];
  storage(): StorageDescriptor[];
  performance(): string;
  record(text: string): void;
}

class ExtensionContextImpl implements ExtensionContext {
  private permissions: string[];
  private sources: ExtensionDataSources;
  private active: boolean = true;
  constructor(permissions: string[], sources: ExtensionDataSources) {
    this.permissions = permissions.slice(); this.sources = sources;
  }
  private check(permission: string): void {
    if (!this.active) { throw new Error('EXTENSION_CONTEXT_DISPOSED'); }
    if (!this.permissions.includes(permission)) { throw new Error('EXTENSION_PERMISSION'); }
  }
  config(): ConfigSnapshot { this.check('config'); return this.sources.config(); }
  logs(limit: number): RuntimeEvent[] {
    this.check('logs');
    return this.sources.logs(Math.max(1, Math.min(100, Math.floor(limit))));
  }
  network(limit: number): NetworkRecord[] {
    this.check('network');
    return this.sources.network(Math.max(1, Math.min(100, Math.floor(limit))));
  }
  storage(): StorageDescriptor[] { this.check('storage'); return this.sources.storage(); }
  performance(): string { this.check('performance'); return this.sources.performance(); }
  record(text: string): void { this.check('record'); this.sources.record(text); }
  revoke(): void { this.active = false; }
}

class ExtensionSlot {
  extension: PanelExtension;
  context: ExtensionContextImpl;
  descriptor: ExtensionDescriptor = new ExtensionDescriptor();
  busy: boolean = false;
  initialized: boolean = false;
  generation: number = 0;
  pending: Promise<string> = Promise.resolve('');
  constructor(extension: PanelExtension, context: ExtensionContextImpl) {
    this.extension = extension; this.context = context;
    this.descriptor.id = extension.id; this.descriptor.title = extension.title.slice(0, 128);
    this.descriptor.subtitle = extension.subtitle.slice(0, 256); this.descriptor.symbol = extension.symbol;
    this.descriptor.group = extension.group; this.descriptor.order = extension.order;
    this.descriptor.permissions = extension.permissions.slice();
    this.descriptor.customUi = extension.render !== undefined;
  }
}

/** 扩展面板失败隔离：单次调用 3 秒、输出 16KiB；失败保留状态，只有显式重试才恢复。 */
export class PanelExtensionRegistry {
  private slots: Map<string, ExtensionSlot> = new Map();
  private sources: ExtensionDataSources;
  private timeoutMs: number;
  private active: boolean = true;
  private disposed: boolean = false;
  private transitioning: boolean = false;
  private inconsistent: boolean = false;
  constructor(sources: ExtensionDataSources, timeoutMs: number = 3000, active: boolean = true) {
    this.sources = sources; this.timeoutMs = Math.max(20, Math.min(10000, timeoutMs));
    this.active = active;
  }
  async register(extension: PanelExtension): Promise<void> {
    if (this.disposed || this.transitioning || !validId(extension.id) || this.slots.size >= 16 ||
      extension.version !== 1 || !Number.isFinite(extension.order) ||
      !['request', 'observe', 'tools', 'custom'].includes(extension.group) ||
      extension.permissions.length > 6 ||
      extension.permissions.some((permission: string) =>
        !['config', 'logs', 'network', 'storage', 'performance', 'record'].includes(permission))) {
      throw new Error('EXTENSION_REGISTRATION');
    }
    if (this.slots.has(extension.id)) { throw new Error('EXTENSION_DUPLICATE'); }
    const slot = new ExtensionSlot(extension, new ExtensionContextImpl(extension.permissions, this.sources));
    this.slots.set(extension.id, slot);
    if (!this.active) { slot.context.revoke(); slot.descriptor.status = 'paused'; return; }
    slot.initialized = true;
    await this.invoke(slot, async (): Promise<string> => {
      if (slot.extension.initialize) { await slot.extension.initialize(slot.context); }
      return '';
    });
  }
  async unregister(id: string): Promise<void> {
    const slot = this.slot(id);
    if (slot.busy || this.transitioning) { throw new Error('EXTENSION_BUSY'); }
    slot.context.revoke(); this.slots.delete(id);
    try {
      if (slot.initialized && slot.extension.dispose) {
        await bounded(slot.extension.dispose(), this.timeoutMs);
      }
    } catch (error) {
      this.sources.record('扩展清理失败：' + redact(errorText(error as Error)).slice(0, 256));
    }
  }
  async setActive(active: boolean): Promise<void> {
    if (this.disposed) { throw new Error('EXTENSION_DISPOSED'); }
    if (this.transitioning) { throw new Error('EXTENSION_BUSY'); }
    if (active && this.inconsistent) { throw new Error('EXTENSION_CLEANUP_INCONSISTENT'); }
    if (this.active === active && !this.inconsistent) { return; }
    this.active = active; this.transitioning = true;
    if (!active) {
      this.slots.forEach((slot: ExtensionSlot) => { slot.context.revoke(); slot.generation++; });
    }
    let failure: Error | undefined;
    try {
      for (const slot of this.slots.values()) {
        if (active) {
          if (slot.busy) { throw new Error('EXTENSION_BUSY'); }
          slot.context = new ExtensionContextImpl(slot.extension.permissions, this.sources);
          slot.initialized = true;
          await this.invoke(slot, async (): Promise<string> => {
            if (slot.extension.initialize) { await slot.extension.initialize(slot.context); }
            return '';
          });
        } else {
          const cleanup = slot.pending.catch(() => '').then(async () => {
            try { if (slot.initialized && slot.extension.dispose) { await slot.extension.dispose(); } }
            finally { slot.initialized = false; slot.descriptor.status = 'paused'; }
          });
          slot.pending = cleanup.then(() => '');
          slot.busy = true;
          const pending = slot.pending;
          pending.then(() => { if (slot.pending === pending) { slot.busy = false; } },
            () => { if (slot.pending === pending) { slot.busy = false; } });
          try { await bounded(cleanup, this.timeoutMs); } catch (error) {
            slot.descriptor.status = 'failed';
            slot.descriptor.error = redact(errorText(error as Error));
            failure = error as Error;
          }
        }
      }
      if (failure) { throw failure; }
      this.inconsistent = false;
    } catch (error) { this.inconsistent = true; throw error as Error; }
    finally { this.transitioning = false; }
  }
  list(): ExtensionDescriptor[] {
    return Array.from(this.slots.values()).map((slot: ExtensionSlot): ExtensionDescriptor => {
      const source = slot.descriptor, result = new ExtensionDescriptor();
      result.id = source.id; result.title = source.title; result.subtitle = source.subtitle;
      result.symbol = source.symbol; result.group = source.group; result.order = source.order;
      result.permissions = source.permissions.slice(); result.status = source.status;
      result.error = source.error; result.customUi = source.customUi;
      return result;
    }).sort((a: ExtensionDescriptor, b: ExtensionDescriptor) => a.order - b.order);
  }
  render(id: string): WrappedBuilder<[]> | undefined { return this.slot(id).extension.render; }
  async refresh(id: string): Promise<ExtensionSnapshot> {
    this.checkActive();
    const slot = this.slot(id);
    if (slot.descriptor.status === 'failed') { throw new Error('EXTENSION_FAILED_RETRY_REQUIRED'); }
    if (!slot.extension.snapshot) { return this.emptySnapshot(slot); }
    const output = await this.invoke(slot, async (): Promise<string> => {
      const snapshot = await slot.extension.snapshot!();
      return JSON.stringify(snapshot);
    });
    return this.parseSnapshot(output, slot);
  }
  async action(id: string, actionId: string, payload: string): Promise<ExtensionSnapshot | void> {
    this.checkActive();
    const slot = this.slot(id);
    if (slot.descriptor.status === 'failed') { throw new Error('EXTENSION_FAILED_RETRY_REQUIRED'); }
    if (!slot.extension.action) { throw new Error('EXTENSION_ACTION_UNSUPPORTED'); }
    if (payload.length > 16384) { throw new Error('EXTENSION_ACTION_PAYLOAD'); }
    const output = await this.invoke(slot, async (): Promise<string> => {
      const next = await slot.extension.action!(actionId, payload);
      return next ? JSON.stringify(next) : '';
    });
    return output ? this.parseSnapshot(output, slot) : undefined;
  }
  async retry(id: string): Promise<void> {
    this.checkActive();
    const slot = this.slot(id);
    if (slot.busy) { throw new Error('EXTENSION_BUSY'); }
    slot.context.revoke();
    const generation = slot.generation + 1;
    await this.invoke(slot, async (): Promise<string> => {
      if (slot.extension.dispose) { await slot.extension.dispose(); }
      if (slot.generation !== generation || this.disposed) { throw new Error('EXTENSION_CONTEXT_DISPOSED'); }
      slot.context = new ExtensionContextImpl(slot.extension.permissions, this.sources);
      slot.initialized = true;
      if (slot.extension.initialize) { await slot.extension.initialize(slot.context); }
      return '';
    });
  }
  async dispose(): Promise<void> {
    this.disposed = true;
    for (const slot of this.slots.values()) {
      slot.context.revoke(); slot.generation++;
      const cleanup = slot.pending.catch(() => '').then(async () => {
        if (slot.initialized && slot.extension.dispose) {
          try { await slot.extension.dispose(); } finally { slot.initialized = false; }
        }
      });
      try { await bounded(cleanup, this.timeoutMs); } catch (error) {
        this.sources.record('扩展销毁失败：' + redact(errorText(error as Error)).slice(0, 256));
      }
    }
    this.slots.clear();
  }
  private emptySnapshot(slot: ExtensionSlot): ExtensionSnapshot {
    const snapshot = new ExtensionSnapshot();
    snapshot.status = slot.descriptor.status; snapshot.subtitle = slot.descriptor.subtitle;
    snapshot.updatedAt = Date.now();
    return snapshot;
  }
  private parseSnapshot(raw: string, slot: ExtensionSlot): ExtensionSnapshot {
    if (byteLength(raw) > 65536) { throw new Error('EXTENSION_OUTPUT_LIMIT'); }
    let snapshot: ExtensionSnapshot;
    try { snapshot = JSON.parse(raw) as ExtensionSnapshot; } catch (_) { throw new Error('EXTENSION_OUTPUT_SCHEMA'); }
    if (!snapshot || typeof snapshot !== 'object' || !Array.isArray(snapshot.sections) ||
      snapshot.sections.length > 16) { throw new Error('EXTENSION_OUTPUT_SCHEMA'); }
    const sections: ExtensionSection[] = [];
    for (const section of snapshot.sections) {
      if (!section || typeof section.id !== 'string' || typeof section.title !== 'string' ||
        !['status', 'fields', 'table', 'code', 'json', 'notice', 'actions'].includes(section.kind)) {
        throw new Error('EXTENSION_OUTPUT_SCHEMA');
      }
      const clean: ExtensionSection = {
        id: section.id.slice(0, 64), title: section.title.slice(0, 128), kind: section.kind,
        text: redact(section.text ?? '').slice(0, 16384), collapsed: section.collapsed === true
      };
      if (Array.isArray(section.columns)) {
        clean.columns = section.columns.slice(0, 8).map((value: string) => redact(value).slice(0, 128));
      }
      if (Array.isArray(section.rows)) {
        clean.rows = section.rows.slice(0, 200).map((row: ExtensionRow): ExtensionRow => {
          return { key: redact(row?.key ?? '').slice(0, 256), value: redact(row?.value ?? '').slice(0, 2048),
            type: redact(row?.type ?? '').slice(0, 64) };
        });
      }
      if (Array.isArray(section.fields)) {
        clean.fields = section.fields.slice(0, 64).map((field: ExtensionField): ExtensionField => {
          return { key: redact(field?.key ?? '').slice(0, 256), label: redact(field?.label ?? '').slice(0, 128),
            value: redact(field?.value ?? '').slice(0, 2048), kind: field?.kind === 'code' ? 'code' : 'text' };
        });
      }
      if (Array.isArray(section.actions)) {
        clean.actions = section.actions.slice(0, 8).map((action: ExtensionAction): ExtensionAction => {
          return { id: action?.id?.slice(0, 64) ?? '', label: redact(action?.label ?? '').slice(0, 64),
            danger: action?.danger === true, primary: action?.primary === true,
            confirm: redact(action?.confirm ?? '').slice(0, 256) };
        });
      }
      sections.push(clean);
    }
    const result = new ExtensionSnapshot();
    result.status = redact(snapshot.status ?? slot.descriptor.status).slice(0, 32);
    result.subtitle = redact(snapshot.subtitle ?? slot.descriptor.subtitle).slice(0, 256);
    result.sections = sections; result.updatedAt = Date.now();
    return result;
  }
  private checkActive(): void {
    if (!this.active) { throw new Error('EXTENSION_STOPPED'); }
    if (this.inconsistent) { throw new Error('EXTENSION_CLEANUP_INCONSISTENT'); }
    if (this.transitioning) { throw new Error('EXTENSION_BUSY'); }
  }
  private slot(id: string): ExtensionSlot {
    const slot = this.slots.get(id);
    if (this.disposed || !slot) { throw new Error('EXTENSION_MISSING'); }
    return slot;
  }
  private async invoke(slot: ExtensionSlot, action: () => Promise<string>): Promise<string> {
    if (slot.busy) { throw new Error('EXTENSION_BUSY'); }
    slot.busy = true;
    const generation = ++slot.generation;
    let pending: Promise<string>;
    try { pending = action(); } catch (error) { pending = Promise.reject(new Error(errorText(error as Error))); }
    slot.pending = pending;
    pending.then(() => { if (slot.pending === pending) { slot.busy = false; } },
      () => { if (slot.pending === pending) { slot.busy = false; } });
    try {
      const output = await bounded(pending, this.timeoutMs);
      if (this.disposed || slot.generation !== generation) { throw new Error('EXTENSION_CONTEXT_DISPOSED'); }
      if (byteLength(output) > 65536) { throw new Error('EXTENSION_OUTPUT_LIMIT'); }
      slot.descriptor.status = 'ready'; slot.descriptor.error = '';
      return output;
    } catch (error) {
      slot.generation++;
      slot.context.revoke(); slot.descriptor.status = 'failed';
      slot.descriptor.error = redact(errorText(error as Error));
      this.sources.record('扩展失败：' + slot.descriptor.id + ' ' + slot.descriptor.error.slice(0, 256));
      throw error as Error;
    }
  }
}
