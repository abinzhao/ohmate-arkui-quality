import {
  ConfigEntry, ConfigPersistence, ConfigSnapshot, ConfigValue, EnvironmentDefinition, EnvironmentOverride,
  FlagDefinition, ResetParticipant, bounded, copyEntries, copySnapshot, errorText,
  byteLength, validId, validValue
} from './RuntimeTypes';

const PANEL_PATTERN: RegExp =
  /^(overview|environment|network|data|logs|performance|web|timeline|storage|design|plugins|ext:[a-zA-Z][a-zA-Z0-9._-]{0,63})$/;
const MAX_SNAPSHOT_BYTES: number = 65536;
const MAX_ENVIRONMENT_OVERRIDES: number = 64;
const MAX_ENVIRONMENT_OVERRIDE_ENTRIES: number = 512;

// 进程生命周期标记：区分进程冷启动与同进程内的 Ability 重建。
// restart 队列在每次重建后应用；next-launch 只在进程启动时应用。
let processInitialized: boolean = false;

export class Configuration {
  private defaultId: string;
  private persistence: ConfigPersistence;
  private allowed: boolean;
  private environments: EnvironmentDefinition[] = [];
  private flags: FlagDefinition[] = [];
  private participants: ResetParticipant[] = [];
  private listeners: Map<number, (value: ConfigSnapshot) => void> = new Map();
  private listenerId: number = 0;
  private current: ConfigSnapshot = new ConfigSnapshot();
  private tail: Promise<void> = Promise.resolve();
  private queued: number = 0;
  private initialized: boolean = false;
  private disposed: boolean = false;
  private inconsistent: boolean = false;
  private timeoutMs: number;
  switching: boolean = false;
  notices: string[] = [];

  constructor(defaultId: string, persistence: ConfigPersistence, allowed: boolean = true, timeoutMs: number = 5000) {
    this.defaultId = defaultId;
    this.persistence = persistence;
    this.allowed = allowed;
    this.timeoutMs = Math.max(20, Math.min(15000, timeoutMs));
  }

  registerEnvironment(definition: EnvironmentDefinition): void {
    if (this.initialized || !validId(definition.id) || this.environments.length >= 16 ||
      this.environments.some((item: EnvironmentDefinition) => item.id === definition.id)) {
      throw new Error('ENVIRONMENT_REGISTRATION');
    }
    const keys: Set<string> = new Set();
    if (definition.values.length > 128) { throw new Error('CONFIG_LIMIT'); }
    definition.values.forEach((entry: ConfigEntry) => {
      if (!validId(entry.key) || !validValue(entry.value) || keys.has(entry.key)) {
        throw new Error('CONFIG_VALUE');
      }
      keys.add(entry.key);
    });
    const editable = definition.editableKeys?.slice();
    if (editable !== undefined &&
      (editable.length > 128 || editable.some((key: string) => !validId(key) || !keys.has(key)))) {
      throw new Error('ENVIRONMENT_EDITABLE_KEYS');
    }
    this.environments.push({ id: definition.id, label: definition.label.slice(0, 128),
      values: copyEntries(definition.values), kind: definition.kind ?? 'custom',
      description: (definition.description ?? '').slice(0, 256), editableKeys: editable });
  }

  registerFlag(definition: FlagDefinition): void {
    if (this.initialized || !validId(definition.key) || !validValue(definition.defaultValue) ||
      !['hot', 'restart', 'next-launch'].includes(definition.effect) || this.flags.length >= 128 ||
      this.flags.some((item: FlagDefinition) => item.key === definition.key)) { throw new Error('FLAG_REGISTRATION'); }
    this.flags.push({ key: definition.key, label: definition.label.slice(0, 128),
      defaultValue: definition.defaultValue, effect: definition.effect });
  }

  async initialize(): Promise<void> {
    if (this.initialized || this.disposed) { throw new Error('CONFIG_LIFECYCLE'); }
    if (!this.environments.some((item: EnvironmentDefinition) => item.id === this.defaultId)) {
      throw new Error('DEFAULT_ENVIRONMENT');
    }
    this.initialized = true;
    this.current.environment = this.defaultId;
    if (this.allowed) {
      const processLaunch = !processInitialized;
      processInitialized = true;
      try {
        const raw = await this.persistence.load();
        if (byteLength(raw) > MAX_SNAPSHOT_BYTES) { throw new Error('CONFIG_SIZE'); }
        if (raw) { this.restore(JSON.parse(raw) as ConfigSnapshot, processLaunch); }
      } catch (error) {
        this.current = new ConfigSnapshot(); this.current.environment = this.defaultId;
        this.notice('RESTORE_DEFAULT: ' + errorText(error as Error));
      }
    }
    this.current.values = this.resolve(this.current);
    if (this.allowed) {
      try { await this.persistence.save(JSON.stringify(this.current)); }
      catch (error) { this.notice('STARTUP_SAVE_FAILED: ' + errorText(error as Error)); }
    }
  }

  private restore(saved: ConfigSnapshot, processLaunch: boolean): void {
    if (!saved || (saved.schemaVersion !== 1 && saved.schemaVersion !== 2) ||
      !Number.isSafeInteger(saved.version) || saved.version < 0 ||
      !Array.isArray(saved.overrides) || !Array.isArray(saved.pending) ||
      (saved.restart !== undefined && !Array.isArray(saved.restart)) ||
      (saved.environmentOverrides !== undefined && !Array.isArray(saved.environmentOverrides))) {
      throw new Error('CONFIG_SCHEMA');
    }
    // 旧快照没有 restart 队列；按空队列兼容，不拒绝整个快照。
    const restart: ConfigEntry[] = Array.isArray(saved.restart) ? saved.restart : [];
    const savedEntries: ConfigEntry[] = saved.overrides.concat(restart, saved.pending);
    if (savedEntries.length > 256 ||
      savedEntries.some((entry: ConfigEntry) =>
        !entry || !validId(entry.key) || !validValue(entry.value))) { throw new Error('CONFIG_SCHEMA'); }
    const environmentOverrides: EnvironmentOverride[] = [];
    let overrideCount: number = 0;
    if (Array.isArray(saved.environmentOverrides)) {
      if (saved.environmentOverrides.length > MAX_ENVIRONMENT_OVERRIDES) { throw new Error('CONFIG_SCHEMA'); }
      for (const item of saved.environmentOverrides) {
        const environment = this.environments.find((entry: EnvironmentDefinition) =>
          entry.id === item?.environmentId);
        if (!environment || !Array.isArray(item.values) || item.values.length > MAX_ENVIRONMENT_OVERRIDES) {
          this.notice('RESTORE_ENVIRONMENT_REJECTED'); continue;
        }
        const seen: Set<string> = new Set();
        const values: ConfigEntry[] = [];
        for (const entry of item.values) {
          if (!entry || !validId(entry.key) || !validValue(entry.value) || seen.has(entry.key)) {
            this.notice('RESTORE_ENVIRONMENT_VALUE_REJECTED'); continue;
          }
          const flag = this.flags.find((value: FlagDefinition) => value.key === entry.key);
          const base = environment.values.find((value: ConfigEntry) => value.key === entry.key);
          const expected: ConfigValue | undefined = flag?.defaultValue ?? base?.value;
          // 未知 key 或类型不一致不恢复；环境值必须仍属于当前注册定义。
          if (expected === undefined || typeof expected !== typeof entry.value ||
            (environment.editableKeys !== undefined && !environment.editableKeys.includes(entry.key))) {
            this.notice('RESTORE_ENVIRONMENT_VALUE_REJECTED'); continue;
          }
          seen.add(entry.key); values.push({ key: entry.key, value: entry.value });
        }
        if (values.length) {
          const copy = new EnvironmentOverride();
          copy.environmentId = environment.id; copy.values = values;
          environmentOverrides.push(copy); overrideCount += values.length;
        }
      }
    }
    if (overrideCount > MAX_ENVIRONMENT_OVERRIDE_ENTRIES) { throw new Error('CONFIG_SCHEMA'); }
    this.current.environmentOverrides = environmentOverrides;
    if (this.environments.some((item: EnvironmentDefinition) => item.id === saved.environment)) {
      this.current.environment = saved.environment;
    } else { this.notice('ENVIRONMENT_REMOVED'); }
    this.current.version = saved.version;
    this.current.enabled = saved.enabled === true;
    this.current.panel = typeof saved.panel === 'string' && PANEL_PATTERN.test(saved.panel) ? saved.panel : 'overview';
    this.current.theme = ['system', 'light', 'dark'].includes(saved.theme) ? saved.theme : 'system';
    this.current.language = ['system', 'zh-CN', 'en'].includes(saved.language) ? saved.language : 'system';
    savedEntries.forEach((entry: ConfigEntry, index: number) => {
      const flag = this.flags.find((item: FlagDefinition) => item.key === entry.key);
      if (!flag || typeof flag.defaultValue !== typeof entry.value || !validValue(entry.value)) {
        this.notice('RESTORE_FLAG_REJECTED');
        return;
      }
      // 已生效的覆盖不能退回待启动队列；同进程重建只保留尚未应用的 next-launch 值。
      if (index >= saved.overrides.length && flag.effect === 'next-launch' && !processLaunch) {
        this.put(this.current.pending, entry.key, entry.value);
      } else {
        this.put(this.current.overrides, entry.key, entry.value);
      }
    });
  }

  listEnvironments(): EnvironmentDefinition[] {
    return this.environments.map((item: EnvironmentDefinition): EnvironmentDefinition => {
      return { id: item.id, label: item.label, values: copyEntries(item.values), kind: item.kind,
        description: item.description, editableKeys: item.editableKeys?.slice() };
    });
  }

  listFlags(): FlagDefinition[] {
    return this.flags.map((item: FlagDefinition): FlagDefinition => {
      return { key: item.key, label: item.label, defaultValue: item.defaultValue, effect: item.effect };
    });
  }

  getCurrentConfig(): ConfigSnapshot { return copySnapshot(this.current); }
  get(key: string): ConfigValue | undefined {
    return this.current.values.find((item: ConfigEntry) => item.key === key)?.value;
  }
  freeze(): ConfigSnapshot {
    this.assertHealthy();
    if (this.switching) { throw new Error('CONFIG_SWITCHING'); }
    return this.getCurrentConfig();
  }

  switchEnvironment(id: string): Promise<void> {
    return this.enqueue(async () => {
      if (!this.environments.some((item: EnvironmentDefinition) => item.id === id)) {
        throw new Error('UNKNOWN_ENVIRONMENT');
      }
      const next = copySnapshot(this.current);
      next.environment = id;
      await this.commit(next, true);
    });
  }

  /** 写入环境级覆盖；只影响指定环境，切换环境后仍保留。 */
  setEnvironmentValue(environmentId: string, key: string, value: ConfigValue): Promise<void> {
    return this.enqueue(async () => {
      const environment = this.environments.find((item: EnvironmentDefinition) => item.id === environmentId);
      if (!environment) { throw new Error('UNKNOWN_ENVIRONMENT'); }
      if (!validId(key) || !validValue(value)) { throw new Error('ENVIRONMENT_VALUE'); }
      if (environment.editableKeys !== undefined && !environment.editableKeys.includes(key)) {
        throw new Error('ENVIRONMENT_READ_ONLY');
      }
      const flag = this.flags.find((item: FlagDefinition) => item.key === key);
      const base = environment.values.find((item: ConfigEntry) => item.key === key);
      const expected: ConfigValue | undefined = flag?.defaultValue ?? base?.value;
      if (expected === undefined) { throw new Error('UNKNOWN_ENVIRONMENT_KEY'); }
      if (typeof expected !== typeof value) { throw new Error('ENVIRONMENT_VALUE_TYPE'); }
      const next = copySnapshot(this.current);
      let bucket = next.environmentOverrides.find((item: EnvironmentOverride) =>
        item.environmentId === environmentId);
      if (!bucket) {
        bucket = new EnvironmentOverride(); bucket.environmentId = environmentId;
        next.environmentOverrides.push(bucket);
      }
      if (bucket.values.length >= MAX_ENVIRONMENT_OVERRIDES && !bucket.values.some((item: ConfigEntry) =>
        item.key === key)) { throw new Error('ENVIRONMENT_OVERRIDE_LIMIT'); }
      this.put(bucket.values, key, value);
      await this.commit(next, true);
    });
  }

  /** 移除指定环境的全部用户覆盖，回到宿主注册值。 */
  resetEnvironmentValues(environmentId: string): Promise<void> {
    return this.enqueue(async () => {
      if (!this.environments.some((item: EnvironmentDefinition) => item.id === environmentId)) {
        throw new Error('UNKNOWN_ENVIRONMENT');
      }
      const next = copySnapshot(this.current);
      const before = next.environmentOverrides.length;
      next.environmentOverrides = next.environmentOverrides.filter((item: EnvironmentOverride) =>
        item.environmentId !== environmentId);
      if (next.environmentOverrides.length === before) { return; }
      await this.commit(next, true);
    });
  }

  setFlag(key: string, value: ConfigValue): Promise<void> {
    return this.enqueue(async () => {
      const flag = this.flags.find((item: FlagDefinition) => item.key === key);
      if (!flag) { throw new Error('UNKNOWN_FLAG'); }
      if (typeof flag.defaultValue !== typeof value || !validValue(value)) { throw new Error('FLAG_TYPE'); }
      const next = copySnapshot(this.current);
      // hot 立即生效；restart 等待 Ability 重建；next-launch 等待进程下次启动。
      const target: ConfigEntry[] = flag.effect === 'hot' ? next.overrides
        : flag.effect === 'restart' ? next.restart : next.pending;
      this.put(target, key, value);
      await this.commit(next, flag.effect === 'hot');
    });
  }

  setEnabled(enabled: boolean): Promise<void> {
    return this.enqueue(async () => {
      const next = copySnapshot(this.current); next.enabled = enabled;
      await this.commit(next, false);
    });
  }
  setPanel(panel: string): Promise<void> {
    return this.enqueue(async () => {
      if (!PANEL_PATTERN.test(panel)) { throw new Error('UNKNOWN_PANEL'); }
      const next = copySnapshot(this.current); next.panel = panel;
      await this.commit(next, false);
    });
  }
  setPresentation(theme: string, language: string): Promise<void> {
    return this.enqueue(async () => {
      if (!['system', 'light', 'dark'].includes(theme) || !['system', 'zh-CN', 'en'].includes(language)) {
        throw new Error('PRESENTATION_VALUE');
      }
      const next = copySnapshot(this.current);
      next.theme = theme; next.language = language;
      await this.commit(next, true);
    });
  }
  restoreDefaults(): Promise<void> {
    return this.enqueue(async () => {
      const next = new ConfigSnapshot(); next.environment = this.defaultId;
      await this.commit(next, true);
    });
  }

  subscribe(listener: (value: ConfigSnapshot) => void): () => void {
    if (this.listeners.size >= 64 || this.disposed) { throw new Error('SUBSCRIPTION_LIMIT'); }
    const id = ++this.listenerId;
    if (this.allowed) { this.listeners.set(id, listener); }
    return () => { this.listeners.delete(id); };
  }
  onReset(participant: ResetParticipant): () => void {
    if (!validId(participant.id) || this.participants.length >= 32 || this.switching ||
      this.participants.some((item: ResetParticipant) => item.id === participant.id)) {
      throw new Error('RESET_REGISTRATION');
    }
    if (this.allowed) { this.participants.push(participant); }
    return () => {
      if (this.switching) { throw new Error('CONFIG_SWITCHING'); }
      this.participants = this.participants.filter((item: ResetParticipant) => item !== participant);
    };
  }

  private enqueue(action: () => Promise<void>): Promise<void> {
    if (!this.allowed) { return Promise.resolve(); }
    if (this.queued >= 16) { return Promise.reject(new Error('CONFIG_QUEUE_LIMIT')); }
    this.queued++;
    const operation = this.tail.then(async () => { this.assertHealthy(); await action(); });
    this.tail = operation.then(() => { this.queued--; }, () => { this.queued--; });
    return operation;
  }
  private assertHealthy(): void {
    if (this.inconsistent) { throw new Error('CONFIG_INCONSISTENT'); }
    if (!this.initialized || this.disposed) { throw new Error('CONFIG_LIFECYCLE'); }
  }
  private async commit(next: ConfigSnapshot, resources: boolean): Promise<void> {
    const operation = this.commitTransaction(next, resources);
    try { await bounded(operation, this.timeoutMs); } catch (error) {
      if (errorText(error as Error) === 'TIMEOUT') {
        // Do not race compensation against an unknown in-flight resource operation.
        // The transaction compensates when that operation settles; no later request may use it.
        this.inconsistent = true;
        this.notice('CONFIG_TIMEOUT: 资源结果未知，需要重新初始化');
        throw new Error('CONFIG_INCONSISTENT');
      }
      throw new Error(errorText(error as Error));
    }
  }
  private async commitTransaction(next: ConfigSnapshot, resources: boolean): Promise<void> {
    const previous = copySnapshot(this.current);
    next.version = previous.version + (resources ? 1 : 0);
    next.values = this.resolve(next);
    const prepared: ResetParticipant[] = [];
    let saveAttempted = false;
    this.switching = true;
    try {
      if (resources) {
        for (const participant of this.participants) {
          prepared.push(participant);
          await participant.prepare(copySnapshot(previous), copySnapshot(next));
          this.assertHealthy();
        }
      }
      saveAttempted = true;
      await this.persistence.save(JSON.stringify(next));
      this.assertHealthy();
      for (const participant of prepared) { await participant.commit(); this.assertHealthy(); }
      this.assertHealthy();
      this.current = next;
    } catch (error) {
      for (let index = prepared.length - 1; index >= 0; index--) {
        const participant: ResetParticipant = prepared[index];
        try { await participant.rollback(); } catch (rollbackError) {
          this.inconsistent = true; this.notice(errorText(rollbackError as Error));
        }
      }
      if (saveAttempted) {
        try { await this.persistence.save(JSON.stringify(previous)); } catch (restoreError) {
          this.inconsistent = true; this.notice(errorText(restoreError as Error));
        }
      }
      if (this.inconsistent) { throw new Error('CONFIG_INCONSISTENT'); }
      throw new Error(errorText(error as Error));
    } finally { this.switching = false; }
    this.listeners.forEach((listener: (value: ConfigSnapshot) => void) => {
      try { listener(copySnapshot(this.current)); } catch (error) { this.notice(errorText(error as Error)); }
    });
  }
  private resolve(snapshot: ConfigSnapshot): ConfigEntry[] {
    const result: ConfigEntry[] = this.flags.map((flag: FlagDefinition): ConfigEntry => {
      return { key: flag.key, value: flag.defaultValue };
    });
    const environment = this.environments.find((item: EnvironmentDefinition) => item.id === snapshot.environment);
    if (environment) {
      environment.values.forEach((entry: ConfigEntry) => {
        const flag = this.flags.find((item: FlagDefinition) => item.key === entry.key);
        if (flag && typeof flag.defaultValue !== typeof entry.value) { throw new Error('ENVIRONMENT_FLAG_TYPE'); }
        this.put(result, entry.key, entry.value);
      });
      // 环境级覆盖只作用于当前环境；未知 key 已由 set/restore 过滤。
      const overrides = snapshot.environmentOverrides.find((item: EnvironmentOverride) =>
        item.environmentId === environment.id);
      if (overrides) {
        overrides.values.forEach((entry: ConfigEntry) => {
          const flag = this.flags.find((item: FlagDefinition) => item.key === entry.key);
          if (flag && typeof flag.defaultValue !== typeof entry.value) { throw new Error('ENVIRONMENT_FLAG_TYPE'); }
          this.put(result, entry.key, entry.value);
        });
      }
    }
    snapshot.overrides.forEach((entry: ConfigEntry) => this.put(result, entry.key, entry.value));
    return result;
  }
  private put(entries: ConfigEntry[], key: string, value: ConfigValue): void {
    const entry = entries.find((item: ConfigEntry) => item.key === key);
    if (entry) { entry.value = value; } else { entries.push({ key: key, value: value }); }
  }
  private notice(text: string): void {
    this.notices.push(text.slice(0, 512));
    if (this.notices.length > 32) { this.notices.shift(); }
  }
  async dispose(): Promise<void> {
    this.disposed = true;
    await this.tail;
    this.listeners.clear(); this.participants = [];
  }
}
