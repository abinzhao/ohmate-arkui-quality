import { Configuration } from './Configuration';
import { Network } from './Network';
import { EventStore, redact, redactBackup } from './EventStore';
import {
  ConfigSnapshot, DebugPlugin, DebugPluginContext, PluginDescriptor, RuntimeEvent, NetworkRecord, StateDefinition, StateSample,
  StateValue, StorageDescriptor, StorageOperation, StoragePlan, StorageQuery, StorageResource, StorageResult, StorageRow,
  bounded, byteLength, errorText, validId
} from './RuntimeTypes';

class ResourceSlot {
  resource: StorageResource;
  busy: boolean = false;
  generation: number;
  constructor(resource: StorageResource, generation: number) { this.resource = resource; this.generation = generation; }
}
class PlannedOperation {
  plan: StoragePlan;
  slot: ResourceSlot;
  constructor(plan: StoragePlan, slot: ResourceSlot) { this.plan = plan; this.slot = slot; }
}
function copyPlan(plan: StoragePlan): StoragePlan {
  const result = new StoragePlan();
  result.id = plan.id; result.resourceId = plan.resourceId; result.scope = plan.scope;
  result.operation = plan.operation; result.key = plan.key; result.value = plan.value;
  result.backup = plan.backup; result.expiresAt = plan.expiresAt;
  return result;
}

export class StorageRegistry {
  private resources: Map<string, ResourceSlot> = new Map();
  private plans: Map<string, PlannedOperation> = new Map();
  private sequence: number = 0;
  private events: EventStore;
  private disposed: boolean = false;
  constructor(events: EventStore) { this.events = events; }

  register(resource: StorageResource): () => Promise<void> {
    if (this.disposed || !validId(resource.id) || this.resources.has(resource.id) || this.resources.size >= 64 ||
      !['database', 'preferences', 'appstorage-v1', 'appstorage-v2', 'cache'].includes(resource.kind)) {
      throw new Error('STORAGE_RESOURCE_REGISTRATION');
    }
    const slot = new ResourceSlot(resource, ++this.sequence);
    this.resources.set(resource.id, slot);
    return async () => {
      if (slot.busy) { throw new Error('STORAGE_RESOURCE_BUSY'); }
      if (this.resources.get(resource.id) !== slot) { return; }
      this.resources.delete(resource.id);
      this.plans.forEach((item: PlannedOperation, id: string) => { if (item.slot === slot) { this.plans.delete(id); } });
      await resource.dispose();
    };
  }
  list(): StorageDescriptor[] {
    const result: StorageDescriptor[] = [];
    this.resources.forEach((slot: ResourceSlot) => {
      const descriptor = new StorageDescriptor(), resource = slot.resource;
      descriptor.id = resource.id; descriptor.label = resource.label; descriptor.kind = resource.kind;
      descriptor.scope = resource.scope; descriptor.writable = resource.writable;
      result.push(descriptor);
    });
    return result;
  }
  async read(id: string, query: StorageQuery): Promise<StorageRow[]> {
    const slot = this.resource(id);
    if (!Number.isInteger(query.offset) || query.offset < 0 || !Number.isInteger(query.limit) ||
      query.limit < 1 || query.limit > 100 || query.filter.length > 512) { throw new Error('STORAGE_QUERY'); }
    if (slot.busy) { throw new Error('STORAGE_RESOURCE_BUSY'); }
    const rows = await bounded(slot.resource.read(query), 10000);
    if (this.resource(id) !== slot) { throw new Error('STORAGE_RESOURCE_STALE'); }
    if (byteLength(JSON.stringify(rows)) > 262144) { throw new Error('STORAGE_RESULT_LIMIT'); }
    return rows.slice(0, query.limit).map((row: StorageRow): StorageRow => {
      return { key: redact(row.key), value: /token|secret|password|cookie|authorization/i.test(row.key) ?
        '[redacted]' : redact(row.value), type: row.type.slice(0, 64) };
    });
  }
  async schema(id: string): Promise<StorageRow[]> {
    const slot = this.resource(id);
    if (!slot.resource.schema) { return []; }
    const rows = await bounded(slot.resource.schema(), 10000);
    if (this.resource(id) !== slot || byteLength(JSON.stringify(rows)) > 65536) {
      throw new Error('STORAGE_SCHEMA_STALE_OR_LIMIT');
    }
    return rows.map((row: StorageRow): StorageRow => {
      return { key: redact(row.key), value: redact(row.value), type: row.type };
    });
  }
  async prepare(id: string, operation: StorageOperation, key: string, value: string, backup: boolean): Promise<StoragePlan> {
    const slot = this.resource(id);
    if (!slot.resource.writable) { throw new Error('STORAGE_PERMISSION'); }
    if (!['set', 'delete', 'clear', 'delete-resource'].includes(operation) || key.length > 512 || value.length > 16384) {
      throw new Error('STORAGE_OPERATION');
    }
    this.plans.forEach((item: PlannedOperation, planId: string) => {
      if (item.plan.expiresAt < Date.now()) { this.plans.delete(planId); }
    });
    if (this.plans.size >= 16) { throw new Error('STORAGE_PLAN_LIMIT'); }
    const plan = new StoragePlan();
    plan.id = 'storage-' + ++this.sequence; plan.resourceId = id; plan.scope = slot.resource.scope;
    plan.operation = operation; plan.key = key; plan.value = value; plan.backup = backup;
    plan.expiresAt = Date.now() + 60000;
    this.plans.set(plan.id, new PlannedOperation(plan, slot));
    return copyPlan(plan);
  }
  async execute(id: string, confirmed: boolean, persistBackup?: (value: string) => Promise<void>): Promise<StorageResult> {
    if (!confirmed) { throw new Error('STORAGE_CONFIRMATION_REQUIRED'); }
    const item = this.plans.get(id);
    if (!item || item.plan.expiresAt < Date.now()) { this.plans.delete(id); throw new Error('STORAGE_PLAN_EXPIRED'); }
    this.plans.delete(id);
    const slot = this.resource(item.plan.resourceId);
    if (slot !== item.slot || !slot.resource.writable) { throw new Error('STORAGE_PLAN_STALE'); }
    if (slot.busy) { throw new Error('STORAGE_RESOURCE_BUSY'); }
    slot.busy = true;
    const result = new StorageResult(); result.resourceId = item.plan.resourceId;
    try {
      if (item.plan.backup) {
        const raw = await slot.resource.backup();
        if (byteLength(raw) > 65536) { throw new Error('STORAGE_BACKUP_LIMIT'); }
        result.backup = redactBackup(raw);
        if (persistBackup) { await persistBackup(result.backup); }
      }
      if (this.resource(item.plan.resourceId) !== slot) { throw new Error('STORAGE_PLAN_STALE'); }
      // Destructive operations are awaited to completion, never timed out then allowed to race a retry.
      await slot.resource.mutate(item.plan.operation, item.plan.key, item.plan.value);
      if (item.plan.operation === 'delete-resource') {
        this.resources.delete(item.plan.resourceId);
        await slot.resource.dispose();
      }
      this.events.record('storage', item.plan.operation + ' ' + item.plan.resourceId);
      return result;
    } catch (error) {
      this.events.record('storage-error', item.plan.resourceId + ': ' + errorText(error as Error));
      throw new Error(errorText(error as Error));
    } finally { slot.busy = false; }
  }
  private resource(id: string): ResourceSlot {
    const slot = this.resources.get(id);
    if (this.disposed || !slot) { throw new Error('STORAGE_RESOURCE_MISSING'); }
    return slot;
  }
  async dispose(): Promise<void> {
    if (Array.from(this.resources.values()).some((slot: ResourceSlot) => slot.busy)) {
      throw new Error('STORAGE_RESOURCE_BUSY');
    }
    this.disposed = true; this.plans.clear();
    for (const slot of this.resources.values()) {
      try {
        const disposal: Promise<void> = slot.resource.dispose();
        await disposal;
      } catch (error) { this.events.log('warn', 'storage', errorText(error as Error)); }
    }
    this.resources.clear();
  }
}

function copyState(state: StateSample): StateSample {
  const result = new StateSample();
  result.id = state.id; result.label = state.label; result.model = state.model; result.componentId = state.componentId;
  result.value = state.value; result.affectedComponents = state.affectedComponents.slice();
  result.updates = state.updates; result.layouts = state.layouts; result.draws = state.draws; result.timestamp = state.timestamp;
  result.history = state.history.map((entry: StateValue) => {
    const copy = new StateValue(); copy.value = entry.value; copy.timestamp = entry.timestamp; copy.replayable = entry.replayable;
    return copy;
  });
  result.canApply = state.canApply;
  return result;
}
export class StateRegistry {
  private states: Map<string, StateSample> = new Map();
  private appliers: Map<string, (value: string) => void> = new Map();
  private events: EventStore;
  private static readonly HISTORY_LIMIT = 50;
  constructor(events: EventStore) { this.events = events; }
  register(definition: StateDefinition): () => void {
    if (!validId(definition.id) || this.states.has(definition.id) || this.states.size >= 256 ||
      !['V1', 'V2'].includes(definition.model) || definition.affectedComponents.length > 128) {
      throw new Error('STATE_REGISTRATION');
    }
    const state = new StateSample();
    state.id = definition.id; state.label = definition.label.slice(0, 128); state.model = definition.model;
    state.componentId = definition.componentId; state.affectedComponents = definition.affectedComponents.slice();
    state.value = redact(definition.value); state.timestamp = Date.now();
    state.canApply = definition.apply !== undefined;
    const initial = new StateValue(); initial.value = state.value; initial.timestamp = state.timestamp;
    initial.replayable = state.value === definition.value;
    state.history.push(initial);
    this.states.set(state.id, state);
    if (definition.apply) { this.appliers.set(state.id, definition.apply); }
    return () => {
      if (this.states.get(state.id) === state) {
        this.states.delete(state.id); this.appliers.delete(state.id);
      }
    };
  }
  update(id: string, value: string): void {
    const state = this.states.get(id);
    if (!state) { throw new Error('STATE_UNKNOWN'); }
    const sanitized = redact(value);
    const replayable = sanitized === value;
    if (sanitized !== state.value || state.history[state.history.length - 1]?.replayable !== replayable) {
      state.value = sanitized; state.updates++; state.timestamp = Date.now();
      this.record(state, replayable);
      this.events.record('state', state.id + ' → ' + sanitized);
    }
  }
  private record(state: StateSample, replayable: boolean): void {
    const entry = new StateValue(); entry.value = state.value; entry.timestamp = state.timestamp;
    entry.replayable = replayable;
    state.history.push(entry);
    if (state.history.length > StateRegistry.HISTORY_LIMIT) { state.history.shift(); }
  }
  history(id: string): StateValue[] {
    const state = this.states.get(id);
    if (!state) { throw new Error('STATE_UNKNOWN'); }
    return state.history.map((entry: StateValue) => {
      const copy = new StateValue(); copy.value = entry.value; copy.timestamp = entry.timestamp; copy.replayable = entry.replayable;
      return copy;
    });
  }
  /** 时间旅行必须显式确认，并且只有宿主提供写回函数时才可用。 */
  travel(id: string, index: number, confirmed: boolean): void {
    const state = this.states.get(id);
    if (!state) { throw new Error('STATE_UNKNOWN'); }
    const apply = this.appliers.get(id);
    if (!apply) { throw new Error('STATE_TRAVEL_UNAVAILABLE'); }
    if (!confirmed) { throw new Error('STATE_TRAVEL_CONFIRMATION_REQUIRED'); }
    if (!Number.isInteger(index) || index < 0 || index >= state.history.length) throw new Error('STATE_TRAVEL_INDEX');
    const target = state.history[index];
    if (!target.replayable) { throw new Error('STATE_TRAVEL_REDACTED: 已脱敏或截断的状态不可写回'); }
    apply(target.value);
    this.update(id, target.value);
    this.events.record('state', 'travel ' + id + ' → ' + target.value);
  }
  recordLayout(componentId: string): void {
    this.states.forEach((state: StateSample) => { if (state.componentId === componentId) { state.layouts++; } });
  }
  recordDraw(componentId: string): void {
    this.states.forEach((state: StateSample) => { if (state.componentId === componentId) { state.draws++; } });
  }
  list(): StateSample[] { return Array.from(this.states.values()).map(copyState); }
  dispose(): void { this.states.clear(); this.appliers.clear(); }
}

class PluginContext implements DebugPluginContext {
  private configuration: Configuration;
  private events: EventStore;
  private permissions: string[];
  private capture: Network | undefined;
  active: boolean = true;
  constructor(configuration: Configuration, events: EventStore, permissions: string[], network?: Network) {
    this.configuration = configuration; this.events = events; this.permissions = permissions.slice();
    this.capture = network;
  }
  private check(permission: string): void {
    if (!this.active) { throw new Error('PLUGIN_CONTEXT_DISPOSED'); }
    if (!this.permissions.includes(permission)) { throw new Error('PLUGIN_PERMISSION'); }
  }
  config(): ConfigSnapshot { this.check('config'); return this.configuration.getCurrentConfig(); }
  logs(): RuntimeEvent[] { this.check('logs'); return this.events.logs().slice(-100); }
  network(): NetworkRecord[] {
    this.check('network');
    if (!this.capture) { throw new Error('PLUGIN_NETWORK_UNAVAILABLE'); }
    return this.capture.records().slice(-100);
  }
  record(text: string): void { this.check('record'); this.events.log('info', 'plugin', text.slice(0, 4096)); }
}
class PluginSlot {
  plugin: DebugPlugin;
  context: PluginContext;
  descriptor: PluginDescriptor;
  busy: boolean = false;
  opened: boolean = false;
  initialized: boolean = false;
  generation: number = 0;
  pending: Promise<string> = Promise.resolve('');
  constructor(plugin: DebugPlugin, context: PluginContext) {
    this.plugin = plugin; this.context = context; this.descriptor = new PluginDescriptor();
    this.descriptor.id = plugin.id; this.descriptor.label = plugin.label.slice(0, 128);
    this.descriptor.order = plugin.order; this.descriptor.permissions = plugin.permissions.slice();
  }
}
export class PluginRegistry {
  private slots: Map<string, PluginSlot> = new Map();
  get count(): number { return this.slots.size; }
  private configuration: Configuration;
  private events: EventStore;
  private disposed: boolean = false;
  private timeoutMs: number;
  private network: Network | undefined;
  private active: boolean;
  private transitioning: boolean = false;
  private inconsistent: boolean = false;
  constructor(configuration: Configuration, events: EventStore, timeoutMs: number = 3000,
    network?: Network, active: boolean = true) {
    this.configuration = configuration; this.events = events;
    this.timeoutMs = Math.max(20, Math.min(10000, timeoutMs));
    this.network = network; this.active = active;
  }
  async register(plugin: DebugPlugin): Promise<void> {
    if (this.disposed || this.transitioning || !validId(plugin.id) || this.slots.size >= 32) { throw new Error('PLUGIN_REGISTRATION'); }
    if (this.slots.has(plugin.id)) { throw new Error('PLUGIN_DUPLICATE'); }
    if (plugin.version !== 1) { throw new Error('PLUGIN_VERSION'); }
    if (!Number.isFinite(plugin.order) || plugin.permissions.length > 4 ||
      plugin.permissions.some((permission: string) => !['config', 'logs', 'network', 'record'].includes(permission))) {
      throw new Error('PLUGIN_PERMISSION');
    }
    const slot = new PluginSlot(plugin, this.context(plugin.permissions));
    this.slots.set(plugin.id, slot);
    if (!this.active) { slot.context.active = false; slot.descriptor.status = 'paused'; return; }
    slot.initialized = true;
    await this.invoke(slot, async () => { await plugin.initialize(slot.context); return ''; });
  }
  private context(permissions: string[]): PluginContext {
    return new PluginContext(this.configuration, this.events, permissions, this.network);
  }
  /** Revoke access synchronously, then wait for in-flight hooks before releasing their resources. */
  async setActive(active: boolean): Promise<void> {
    if (this.disposed) { throw new Error('PLUGIN_DISPOSED'); }
    if (this.transitioning) { throw new Error('PLUGIN_BUSY'); }
    if (active && this.inconsistent) { throw new Error('PLUGIN_CLEANUP_INCONSISTENT'); }
    if (this.active === active && !this.inconsistent) { return; }
    this.active = active; this.transitioning = true;
    if (!active) {
      this.slots.forEach((slot: PluginSlot) => { slot.context.active = false; slot.generation++; });
    }
    let failure: Error | undefined;
    try {
      for (const slot of this.slots.values()) {
        if (active) {
          if (slot.busy) { throw new Error('PLUGIN_BUSY'); }
          slot.context = this.context(slot.descriptor.permissions); slot.initialized = true;
          await this.invoke(slot, async () => { await slot.plugin.initialize(slot.context); return ''; });
        } else {
          const cleanup = slot.pending.catch(() => '').then(async () => {
            try { if (slot.opened) { await slot.plugin.close(); } }
            finally {
              slot.opened = false;
              if (slot.initialized) { await slot.plugin.dispose(); slot.initialized = false; }
            }
            slot.descriptor.status = 'paused';
          });
          slot.pending = cleanup.then(() => '');
          slot.busy = true;
          const pending = slot.pending;
          pending.then(() => { if (slot.pending === pending) { slot.busy = false; } },
            () => { if (slot.pending === pending) { slot.busy = false; } });
          try { await bounded(cleanup, this.timeoutMs); }
          catch (error) {
            slot.descriptor.status = 'failed'; slot.descriptor.error = redact(errorText(error as Error));
            failure = error as Error;
          }
        }
      }
      if (failure) { throw failure; }
      this.inconsistent = false;
    } catch (error) { this.inconsistent = true; throw error as Error; }
    finally { this.transitioning = false; }
  }
  list(): PluginDescriptor[] {
    return Array.from(this.slots.values()).map((slot: PluginSlot): PluginDescriptor => {
      const result = new PluginDescriptor(), source = slot.descriptor;
      result.id = source.id; result.label = source.label; result.order = source.order;
      result.permissions = source.permissions.slice(); result.status = source.status; result.error = source.error;
      return result;
    }).sort((a: PluginDescriptor, b: PluginDescriptor) => a.order - b.order);
  }
  async retry(id: string): Promise<void> {
    this.checkActive();
    const slot = this.slot(id);
    if (slot.busy) { throw new Error('PLUGIN_BUSY'); }
    slot.context.active = false;
    const generation = slot.generation + 1;
    await this.invoke(slot, async () => {
      await slot.plugin.dispose();
      if (slot.generation !== generation || this.disposed) { throw new Error('PLUGIN_CONTEXT_DISPOSED'); }
      slot.context = this.context(slot.descriptor.permissions); slot.initialized = true;
      await slot.plugin.initialize(slot.context);
      return '';
    });
  }
  async open(id: string): Promise<string> {
    this.checkActive();
    const slot = this.slot(id);
    if (slot.descriptor.status === 'failed') { throw new Error('PLUGIN_FAILED_RETRY_REQUIRED'); }
    return this.invoke(slot, async () => {
      slot.opened = true; await slot.plugin.open();
      if (!slot.context.active) { throw new Error('PLUGIN_CONTEXT_DISPOSED'); }
      return slot.plugin.content();
    });
  }
  async close(id: string): Promise<void> {
    if (!this.active || this.transitioning) { return; }
    const slot = this.slot(id);
    await this.invoke(slot, async () => { await slot.plugin.close(); slot.opened = false; return ''; }, true);
  }
  private checkActive(): void {
    if (!this.active) { throw new Error('PLUGIN_STOPPED'); }
    if (this.inconsistent) { throw new Error('PLUGIN_CLEANUP_INCONSISTENT'); }
    if (this.transitioning) { throw new Error('PLUGIN_BUSY'); }
  }
  async unregister(id: string): Promise<void> {
    const slot = this.slot(id);
    if (slot.busy || this.transitioning) { throw new Error('PLUGIN_BUSY'); }
    slot.context.active = false; this.slots.delete(id);
    try {
      if (slot.initialized) {
        await bounded((async (): Promise<void> => {
          try { if (slot.opened) { await slot.plugin.close(); } }
          finally { await slot.plugin.dispose(); }
        })(), this.timeoutMs);
      }
    } catch (error) {
      this.events.log('warn', 'plugin', errorText(error as Error));
    }
  }
  private slot(id: string): PluginSlot {
    const slot = this.slots.get(id);
    if (this.disposed || !slot) { throw new Error('PLUGIN_MISSING'); }
    return slot;
  }
  private async invoke(slot: PluginSlot, action: () => Promise<string>, cleanup: boolean = false): Promise<string> {
    if (slot.busy) { throw new Error('PLUGIN_BUSY'); }
    const failedCleanup = cleanup && slot.descriptor.status === 'failed';
    const originalError = slot.descriptor.error;
    slot.busy = true;
    const generation = ++slot.generation;
    let pending: Promise<string>;
    try { pending = action(); } catch (error) { pending = Promise.reject(new Error(errorText(error as Error))); }
    slot.pending = pending;
    // A timed-out hook may still be running. Keep the slot busy until it really settles.
    pending.then(() => { if (slot.pending === pending) { slot.busy = false; } },
      () => { if (slot.pending === pending) { slot.busy = false; } });
    try {
      const output = await bounded(pending, this.timeoutMs);
      if ((!slot.context.active && !failedCleanup) || this.disposed || slot.generation !== generation) {
        throw new Error('PLUGIN_CONTEXT_DISPOSED');
      }
      if (byteLength(output) > 16384) { throw new Error('PLUGIN_OUTPUT_LIMIT'); }
      // Cleanup can finish with the failed plugin's context already revoked.
      // It must not imply recovery or replace the original failure with a lifecycle error.
      slot.descriptor.status = failedCleanup ? 'failed' : 'ready';
      slot.descriptor.error = failedCleanup ? originalError : '';
      return redact(output);
    } catch (error) {
      slot.generation++;
      slot.context.active = false; slot.descriptor.status = 'failed';
      slot.descriptor.error = redact(errorText(error as Error));
      this.events.log('error', 'plugin', slot.descriptor.id + ': ' + slot.descriptor.error);
      return '';
    }
  }
  async dispose(): Promise<void> {
    this.disposed = true;
    for (const slot of this.slots.values()) {
      slot.context.active = false; slot.generation++;
      const cleanup = slot.pending.catch(() => '').then(async () => {
        if (slot.initialized) {
          try { if (slot.opened) { await slot.plugin.close(); } }
          finally { await slot.plugin.dispose(); slot.initialized = false; slot.opened = false; }
        }
      });
      try { await bounded(cleanup, this.timeoutMs); } catch (error) {
        this.events.log('warn', 'plugin', errorText(error as Error));
      }
    }
    this.slots.clear();
  }
}
