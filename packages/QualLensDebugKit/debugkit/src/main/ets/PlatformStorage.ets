import { common } from '@kit.AbilityKit';
import { deviceInfo } from '@kit.BasicServicesKit';
import { preferences } from '@kit.ArkData';
import lazy { relationalStore } from '@kit.ArkData';
import { fileIo } from '@kit.CoreFileKit';
import { util } from '@kit.ArkTS';
import { JournalStorage } from './SessionJournal';
import {
  ConfigPersistence, ConfigValue, MockStorage, StorageKind, StorageOperation, StorageQuery, StorageResource, StorageRow, byteLength
} from './RuntimeTypes';

export class PreferencesPersistence implements ConfigPersistence {
  private context: common.Context;
  private name: string;
  private store: preferences.Preferences | undefined = undefined;
  constructor(context: common.Context, scope: string) {
    if (!/^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(scope)) { throw new Error('PERSISTENCE_SCOPE'); }
    this.context = context; this.name = 'quallens_' + scope;
  }
  private async getStore(): Promise<preferences.Preferences> {
    if (!this.store) { this.store = await preferences.getPreferences(this.context, { name: this.name }); }
    return this.store;
  }
  async load(): Promise<string> {
    const value = await (await this.getStore()).get('configuration', '');
    if (typeof value !== 'string') { throw new Error('CONFIG_STORAGE_TYPE'); }
    return value;
  }
  async save(value: string): Promise<void> {
    if (byteLength(value) > 65536) { throw new Error('CONFIG_STORAGE_LIMIT'); }
    const store = await this.getStore();
    await store.put('configuration', value); await store.flush();
  }
}

/** Owns only a dedicated directory below the caller's filesDir; accepts leaf names, never arbitrary paths. */
export class SandboxFiles implements JournalStorage, MockStorage {
  readonly root: string;
  private ready: boolean = false;
  private busy: Set<string> = new Set();
  private sequence: number = 0;
  constructor(filesDir: string, scope: string) {
    if (!/^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(scope)) { throw new Error('FILE_SCOPE'); }
    this.root = filesDir + '/quallens_' + scope;
  }
  async initialize(): Promise<void> {
    if (!await fileIo.access(this.root)) { await fileIo.mkdir(this.root); }
    const stat = await fileIo.lstat(this.root);
    if (stat.isSymbolicLink() || !stat.isDirectory()) { throw new Error('FILE_SCOPE_INVALID'); }
    const pending = (await fileIo.listFile(this.root)).filter((name: string) => /^pending-\d+\.tmp$/.test(name));
    if (pending.length > 64) { throw new Error('FILE_RECOVERY_LIMIT'); }
    for (const name of pending) {
      const path = this.path(name), item = await fileIo.lstat(path);
      if (item.isFile() && !item.isSymbolicLink()) { await fileIo.unlink(path); }
    }
    this.ready = true;
  }
  path(name: string): string {
    if (!/^[A-Za-z][A-Za-z0-9_.-]{0,127}$/.test(name) || name.includes('..')) { throw new Error('FILE_NAME'); }
    return this.root + '/' + name;
  }
  async read(name: string): Promise<string> {
    if (!this.ready) { throw new Error('FILES_NOT_INITIALIZED'); }
    const path = this.path(name);
    if (!await fileIo.access(path)) { return ''; }
    const stat = await fileIo.lstat(path);
    if (stat.isSymbolicLink() || !stat.isFile() || stat.size > 2097152) { throw new Error('FILE_READ_LIMIT'); }
    return fileIo.readText(path, { length: 2097152 });
  }
  async write(name: string, value: string): Promise<void> {
    if (byteLength(value) > 2097152) { throw new Error('FILE_WRITE_LIMIT'); }
    // encodeInto('') returns undefined; empty logs must still replace the export slot atomically.
    const bytes = value.length === 0 ? new Uint8Array(0) : new util.TextEncoder().encodeInto(value);
    await this.writeBytes(name, bytes);
  }
  async readBytes(name: string, maximum: number = 16777216): Promise<Uint8Array> {
    if (!this.ready) { throw new Error('FILES_NOT_INITIALIZED'); }
    const path = this.path(name), stat = await fileIo.lstat(path);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > maximum || maximum > 16777216) {
      throw new Error('FILE_READ_LIMIT');
    }
    const file = await fileIo.open(path, fileIo.OpenMode.READ_ONLY);
    try {
      const buffer = new ArrayBuffer(stat.size);
      let offset = 0;
      while (offset < stat.size) {
        const chunk = new ArrayBuffer(stat.size - offset);
        // read advances filePointer; ReadOptions.offset is relative to that pointer, not absolute.
        const count = await fileIo.read(file.fd, chunk);
        if (count <= 0) { throw new Error('FILE_SHORT_READ'); }
        new Uint8Array(buffer).set(new Uint8Array(chunk, 0, count), offset); offset += count;
      }
      return new Uint8Array(buffer);
    } finally { await fileIo.close(file); }
  }
  async writeBytes(name: string, bytes: Uint8Array): Promise<void> {
    if (!this.ready || this.busy.has(name)) { throw new Error('FILE_BUSY'); }
    if (bytes.length > 16777216) { throw new Error('FILE_WRITE_LIMIT'); }
    const path = this.path(name), temporary = this.path('pending-' + ++this.sequence + '.tmp');
    this.busy.add(name);
    let created = false;
    try {
      if (await fileIo.access(path) && (await fileIo.lstat(path)).isSymbolicLink()) { throw new Error('FILE_LINK'); }
      if (await fileIo.access(temporary)) { throw new Error('FILE_TEMP_CONFLICT'); }
      const file = await fileIo.open(temporary, fileIo.OpenMode.CREATE | fileIo.OpenMode.WRITE_ONLY);
      created = true;
      try {
        let offset = 0;
        while (offset < bytes.length) {
          const count = await fileIo.write(file.fd, bytes.slice(offset).buffer);
          if (count <= 0) { throw new Error('FILE_SHORT_WRITE'); }
          offset += count;
        }
        await fileIo.fsync(file.fd);
      } finally { await fileIo.close(file); }
      await fileIo.rename(temporary, path);
      created = false;
    } finally {
      this.busy.delete(name);
      if (created) { await fileIo.unlink(temporary); }
    }
  }
}

/** Only an explicitly registered leaf directory below cacheDir is writable; links and subdirectories are rejected. */
export class CacheDirectoryResource implements StorageResource {
  id: string;
  kind: StorageKind = 'cache';
  label: string;
  scope: string;
  writable: boolean;
  private root: string;
  private active: boolean = true;
  constructor(id: string, cacheDir: string, directory: string, writable: boolean = false) {
    if (!/^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(directory)) { throw new Error('CACHE_SCOPE'); }
    this.id = id; this.label = directory; this.scope = 'cache/' + directory;
    this.root = cacheDir + '/' + directory; this.writable = writable;
  }
  private async entries(): Promise<string[]> {
    if (!this.active) { throw new Error('CACHE_CLOSED'); }
    if (!await fileIo.access(this.root)) { return []; }
    const stat = await fileIo.lstat(this.root);
    if (!stat.isDirectory() || stat.isSymbolicLink()) { throw new Error('CACHE_SCOPE'); }
    const names = await fileIo.listFile(this.root);
    if (names.length > 1000) { throw new Error('CACHE_ENTRY_LIMIT'); }
    for (const name of names) {
      if (!/^[A-Za-z0-9_.-]{1,128}$/.test(name) || name.includes('..')) { throw new Error('CACHE_NAME'); }
      const entry = await fileIo.lstat(this.root + '/' + name);
      if (!entry.isFile() || entry.isSymbolicLink()) { throw new Error('CACHE_NESTED_OR_LINK_UNSUPPORTED'); }
    }
    return names.sort();
  }
  async read(query: StorageQuery): Promise<StorageRow[]> {
    const names = (await this.entries()).filter((name: string) => name.includes(query.filter));
    const rows: StorageRow[] = [];
    for (const name of names.slice(query.offset, query.offset + query.limit)) {
      const stat = await fileIo.lstat(this.root + '/' + name);
      rows.push({ key: name, value: stat.size + ' bytes', type: 'file' });
    }
    return rows;
  }
  async backup(): Promise<string> {
    const rows: StorageRow[] = [];
    for (const name of await this.entries()) {
      const path = this.root + '/' + name, stat = await fileIo.lstat(path);
      if (stat.size > 32768 || !/\.(json|txt|log)$/.test(name)) { throw new Error('CACHE_BACKUP_UNSUPPORTED'); }
      rows.push({ key: name, value: await fileIo.readText(path), type: 'text' });
      if (byteLength(JSON.stringify(rows)) > 65536) { throw new Error('STORAGE_BACKUP_LIMIT'); }
    }
    return JSON.stringify(rows);
  }
  async mutate(operation: StorageOperation, key: string, value: string): Promise<void> {
    if (!this.writable) { throw new Error('STORAGE_PERMISSION'); }
    if (!['delete', 'clear'].includes(operation)) { throw new Error('CACHE_OPERATION_UNSUPPORTED'); }
    const names = await this.entries();
    if (operation === 'delete' && !names.includes(key)) { throw new Error('STORAGE_KEY_MISSING'); }
    for (const name of operation === 'clear' ? names : [key]) {
      const path = this.root + '/' + name, stat = await fileIo.lstat(path);
      if (!stat.isFile() || stat.isSymbolicLink()) { throw new Error('CACHE_CHANGED'); }
      await fileIo.unlink(path);
    }
  }
  async dispose(): Promise<void> { this.active = false; }
}

export class PreferencesResource implements StorageResource {
  id: string;
  kind: StorageKind = 'preferences';
  label: string;
  scope: string;
  writable: boolean;
  private store: preferences.Preferences;
  private context: common.Context;
  private name: string;
  private allowDelete: boolean;
  private active: boolean = true;
  constructor(id: string, name: string, module: string, store: preferences.Preferences,
    context: common.Context, writable: boolean = false, allowDelete: boolean = false) {
    this.id = id; this.name = name; this.label = name; this.scope = module + '/' + name;
    this.store = store; this.context = context; this.writable = writable; this.allowDelete = allowDelete;
  }
  private check(): void { if (!this.active) { throw new Error('PREFERENCES_RESOURCE_CLOSED'); } }
  async read(query: StorageQuery): Promise<StorageRow[]> {
    this.check();
    const all = await this.store.getAll() as Record<string, preferences.ValueType>;
    const keys = Object.keys(all).filter((key: string) => key.toLowerCase().includes(query.filter.toLowerCase())).sort();
    return keys.slice(query.offset, query.offset + query.limit).map((key: string): StorageRow => {
      const value = all[key];
      return { key: key, value: typeof value === 'string' ? value : String(JSON.stringify(value)),
        type: Array.isArray(value) ? 'array' : typeof value };
    });
  }
  async backup(): Promise<string> {
    this.check();
    const rows = await this.read({ offset: 0, limit: 10001, filter: '' });
    if (rows.length > 10000) { throw new Error('STORAGE_BACKUP_LIMIT'); }
    return JSON.stringify(rows);
  }
  async mutate(operation: StorageOperation, key: string, value: string): Promise<void> {
    this.check();
    if (!this.writable) { throw new Error('STORAGE_PERMISSION'); }
    if (operation === 'delete-resource') {
      if (!this.allowDelete) { throw new Error('STORAGE_DELETE_PERMISSION'); }
      await preferences.deletePreferences(this.context, { name: this.name }); this.active = false; return;
    }
    if (operation === 'clear') { await this.store.clear(); }
    else if (operation === 'delete') { await this.store.delete(key); }
    else {
      if (!await this.store.has(key)) { throw new Error('STORAGE_KEY_MISSING'); }
      const old = await this.store.get(key, '');
      let parsed: ConfigValue = value;
      if (typeof old === 'number') {
        parsed = Number(value); if (!Number.isFinite(parsed) || !value.trim()) { throw new Error('STORAGE_NUMBER'); }
      } else if (typeof old === 'boolean') {
        if (!['true', 'false'].includes(value)) { throw new Error('STORAGE_BOOLEAN'); }
        parsed = value === 'true';
      } else if (typeof old !== 'string') { throw new Error('STORAGE_TYPE_READ_ONLY'); }
      await this.store.put(key, parsed);
    }
    await this.store.flush();
  }
  async dispose(): Promise<void> { this.active = false; }
}

export interface TableRegistration {
  id: string; database: string; table: string; primaryKey: string; module: string; writable: boolean;
}
export class DatabaseTableResource implements StorageResource {
  id: string;
  kind: StorageKind = 'database';
  label: string;
  scope: string;
  writable: boolean;
  private store: relationalStore.RdbStore;
  private table: string;
  private primaryKey: string;
  private active: boolean = true;
  constructor(store: relationalStore.RdbStore, registration: TableRegistration) {
    if (![registration.table, registration.primaryKey].every((s: string) => /^[A-Za-z_][A-Za-z0-9_]{0,63}$/.test(s))) {
      throw new Error('DATABASE_IDENTIFIER');
    }
    this.id = registration.id; this.label = registration.database + ' / ' + registration.table;
    this.scope = registration.module + '/' + registration.database + '/' + registration.table;
    this.writable = registration.writable; this.store = store;
    this.table = registration.table; this.primaryKey = registration.primaryKey;
  }
  private check(): void { if (!this.active) { throw new Error('DATABASE_RESOURCE_CLOSED'); } }
  async schema(): Promise<StorageRow[]> {
    this.check();
    const result = await this.store.querySql('PRAGMA table_info("' + this.table + '")');
    try { return this.rows(result); } finally { result.close(); }
  }
  async read(query: StorageQuery): Promise<StorageRow[]> {
    this.check();
    if (query.table && query.table !== this.table) { throw new Error('DATABASE_TABLE_SCOPE'); }
    const predicates = new relationalStore.RdbPredicates(this.table);
    if (query.filter) { predicates.equalTo(this.primaryKey, query.filter); }
    predicates.orderByAsc(this.primaryKey).limitAs(query.limit).offsetAs(query.offset);
    const result = await this.store.query(predicates);
    try { return this.rows(result); } finally { result.close(); }
  }
  private rows(result: relationalStore.ResultSet): StorageRow[] {
    // Registered single-table queries and PRAGMA have unique columns; joins are out of scope.
    const rows: StorageRow[] = [];
    const names = deviceInfo.sdkApiVersion >= 23 ? result.getColumnNames() : result.columnNames;
    let bytes = 0;
    while (result.goToNextRow()) {
      const values: Record<string, string | number | boolean> = {};
      for (let i = 0; i < names.length; i++) {
        const value = result.getValue(i);
        values[names[i]] = value instanceof Uint8Array ? '[binary ' + value.byteLength + ' bytes]' :
          typeof value === 'bigint' ? value.toString() : typeof value === 'object' ? JSON.stringify(value) : value ?? 'null';
      }
      const body = JSON.stringify(values);
      bytes += byteLength(body);
      if (bytes > 262144) { throw new Error('STORAGE_RESULT_LIMIT'); }
      rows.push({ key: String(values[this.primaryKey] ?? values['name'] ?? rows.length), value: body, type: 'row' });
    }
    return rows;
  }
  async backup(): Promise<string> {
    const rows = await this.read({ offset: 0, limit: 1001, filter: '' });
    if (rows.length > 1000 || rows.some((row: StorageRow) => row.value.includes('[binary '))) {
      throw new Error('STORAGE_BACKUP_INCOMPLETE');
    }
    return JSON.stringify(rows);
  }
  async mutate(operation: StorageOperation, key: string, value: string): Promise<void> {
    this.check();
    if (!this.writable) { throw new Error('STORAGE_PERMISSION'); }
    const predicates = new relationalStore.RdbPredicates(this.table);
    if (operation === 'delete') { predicates.equalTo(this.primaryKey, key); }
    else if (operation !== 'clear') { throw new Error('DATABASE_OPERATION_UNSUPPORTED'); }
    await this.store.delete(predicates);
  }
  async dispose(): Promise<void> { this.active = false; }
}

/** Explicit host mappings support V1/V2 without reflecting arbitrary component state or owning the host store. */
export interface StorageMapping {
  key: string;
  read(): ConfigValue;
  write(value: ConfigValue): void;
  remove(): void;
}
export class MappedStorageResource implements StorageResource {
  id: string;
  kind: StorageKind;
  label: string;
  scope: string;
  writable: boolean;
  private mappings: StorageMapping[];
  private active: boolean = true;
  constructor(id: string, kind: StorageKind, scope: string, mappings: StorageMapping[], writable: boolean = false) {
    if (!['appstorage-v1', 'appstorage-v2'].includes(kind) || mappings.length > 256 ||
      new Set(mappings.map((item: StorageMapping) => item.key)).size !== mappings.length) {
      throw new Error('STORAGE_MAPPING');
    }
    this.id = id; this.kind = kind; this.label = id; this.scope = scope;
    this.mappings = mappings.slice(); this.writable = writable;
  }
  async read(query: StorageQuery): Promise<StorageRow[]> {
    if (!this.active) { throw new Error('STORAGE_RESOURCE_CLOSED'); }
    return this.mappings.filter((entry: StorageMapping) => entry.key.includes(query.filter))
      .slice(query.offset, query.offset + query.limit).map((entry: StorageMapping): StorageRow => {
        const value = entry.read(); return { key: entry.key, value: String(value), type: typeof value };
      });
  }
  async backup(): Promise<string> { return JSON.stringify(await this.read({ offset: 0, limit: 256, filter: '' })); }
  async mutate(operation: StorageOperation, key: string, value: string): Promise<void> {
    if (!this.active || !this.writable) { throw new Error('STORAGE_PERMISSION'); }
    if (operation === 'clear') { this.mappings.forEach((entry: StorageMapping) => entry.remove()); return; }
    const mapping = this.mappings.find((entry: StorageMapping) => entry.key === key);
    if (!mapping) { throw new Error('STORAGE_KEY_MISSING'); }
    if (operation === 'delete') { mapping.remove(); }
    else if (operation === 'set') {
      const old = mapping.read();
      if (typeof old === 'string') { mapping.write(value); }
      else if (typeof old === 'boolean' && ['true', 'false'].includes(value)) { mapping.write(value === 'true'); }
      else if (typeof old === 'number' && value.trim() && Number.isFinite(Number(value))) { mapping.write(Number(value)); }
      else { throw new Error('STORAGE_VALUE_TYPE'); }
    } else { throw new Error('STORAGE_OPERATION_UNSUPPORTED'); }
  }
  async dispose(): Promise<void> { this.active = false; }
}
