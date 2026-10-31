import { common } from '@kit.AbilityKit';
import { preferences, relationalStore } from '@kit.ArkData';
import { NetworkAdapter, StorageResource, StorageKind } from './RuntimeTypes';
import { HttpNetworkAdapter } from './PlatformNetwork';
import { PreferencesResource, DatabaseTableResource, TableRegistration, MappedStorageResource,
  StorageMapping, CacheDirectoryResource } from './PlatformStorage';

// Factories let release-safe consumers use a local structural contract without importing HAR classes.
export function createHttpNetworkAdapter(id: string, origins: string[]): NetworkAdapter {
  return new HttpNetworkAdapter(id, origins);
}
export function createPreferencesResource(id: string, name: string, module: string, store: preferences.Preferences,
  context: common.Context, writable: boolean = false, allowDelete: boolean = false): StorageResource {
  return new PreferencesResource(id, name, module, store, context, writable, allowDelete);
}
export function createDatabaseTableResource(store: relationalStore.RdbStore, registration: TableRegistration): StorageResource {
  return new DatabaseTableResource(store, registration);
}
export function createMappedStorageResource(id: string, kind: StorageKind, scope: string,
  mappings: StorageMapping[], writable: boolean = false): StorageResource {
  return new MappedStorageResource(id, kind, scope, mappings, writable);
}
export function createCacheDirectoryResource(id: string, cacheDir: string, directory: string,
  writable: boolean = false): StorageResource {
  return new CacheDirectoryResource(id, cacheDir, directory, writable);
}
