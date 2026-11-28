import { describe, it, expect } from '@ohos/hypium';
import { abilityDelegatorRegistry } from '@kit.TestKit';
import { preferences, relationalStore } from '@kit.ArkData';
import { fileIo } from '@kit.CoreFileKit';
import {
  SystemArchiveCodec, IssueArchive, SessionJournal, EventStore, SandboxFiles, PreferencesPersistence,
  PreferencesResource, StorageRegistry, DatabaseTableResource, SystemPerformanceAdapter, attachConsole, CrashCase
} from '../../../../Index';

interface HeapHeader { node_count: number; edge_count: number }
interface HeapDocument { snapshot: HeapHeader; nodes: number[]; edges: number[]; strings: string[] }

async function issueFixture(name: string): Promise<Uint8Array> {
  const context = abilityDelegatorRegistry.getAbilityDelegator().getAppContext().getApplicationContext();
  return context.resourceManager.getRawFileContent('issues/' + name + '.zip');
}
async function rejectsIssue(name: string, expected: string): Promise<void> {
  let message = '';
  try { await new IssueArchive(new SystemArchiveCodec()).open(await issueFixture(name)); }
  catch (error) { message = (error as Error).message; }
  expect(message).assertEqual(expected);
}

export default function runtimePlatformTest(): void {
  describe('RuntimePlatformTest', () => {
    it('nativeDeviceFaultOnlyPackagesOpenWithoutCreatingSession', 0, async () => {
      const archive = new IssueArchive(new SystemArchiveCodec());
      const native = await archive.open(await issueFixture('api26-native'));
      expect(native.manifest.scope).assertEqual('device-faultlog');
      expect(native.faultText.includes('SIGABRT')).assertTrue();
      expect(native.faultText.includes('Other thread info:')).assertFalse();
      expect(native.session.events.length).assertEqual(0);
      const freeze = await archive.open(await issueFixture('api20-freeze'));
      expect(freeze.manifest.session).assertEqual('');
      expect(freeze.faultText.includes('Reason: APP_INPUT_BLOCK')).assertTrue();
      expect(freeze.session.events.length).assertEqual(0);
    });
    it('nativeHistoricalCrashFixtureImportPreservesOriginalIdentity', 0, async () => {
      const codec = new SystemArchiveCodec(), source = await issueFixture('device-crash');
      const before = await codec.digest(source);
      const opened = await new IssueArchive(codec).open(source);
      expect(opened.manifest.schemaVersion).assertEqual(1);
      expect(opened.manifest.session).assertEqual('s-f8494daa-4ac9-4f19-808d-c9a277b2a422');
      expect(opened.session.identity.session).assertEqual(opened.manifest.session);
      expect(opened.manifest.bundle).assertEqual('io.ohmate.debug.demo');
      expect(opened.manifest.attachments.length).assertEqual(opened.files.length);
      expect(opened.session.events.some(event =>
        event.text.includes('即将触发 OHMATE_DEMO_EXPECTED_JS_CRASH'))).assertTrue();
      const crashFile = opened.files.find(file => file.name === 'crashes.json');
      expect(crashFile !== undefined).assertTrue();
      if (!crashFile) { throw new Error('DEVICE_FIXTURE_CRASH_MISSING'); }
      const crashes = JSON.parse(codec.decode(crashFile.data)) as CrashCase[];
      expect(crashes.length).assertEqual(1);
      expect(crashes[0].session).assertEqual(opened.manifest.session);
      expect(crashes[0].stack.includes('OHMATE_DEMO_EXPECTED_JS_CRASH')).assertTrue();
      expect(opened.manifest.missing.some(item => item.includes('历史Crash仅包含'))).assertTrue();
      expect(await codec.digest(source)).assertEqual(before);
    });
    it('nativeIssueRejectsIncompatibleVersion', 0, async () => { await rejectsIssue('version', 'MANIFEST_SCHEMA'); });
    it('nativeIssueRejectsManifestIdentity', 0, async () => { await rejectsIssue('identity', 'MANIFEST_IDENTITY'); });
    it('nativeIssueRejectsAttachmentHash', 0, async () => { await rejectsIssue('hash', 'ATTACHMENT_HASH'); });
    it('nativeIssueRejectsMissingManifestField', 0, async () => { await rejectsIssue('missing', 'MANIFEST_SCHEMA'); });
    it('nativeIssueRejectsUnknownManifestField', 0, async () => { await rejectsIssue('unknown', 'MANIFEST_SCHEMA'); });
    it('nativeIssueRejectsTruncatedZip', 0, async () => { await rejectsIssue('truncated', 'ZIP_END'); });
    it('nativeDeflateHashAndIssueRoundTrip', 0, async () => {
      const codec = new SystemArchiveCodec();
      const text = 'QualLens 中文轨迹\n'.repeat(100);
      const bytes = codec.encode(text);
      expect(await codec.digest(codec.encode('abc')))
        .assertEqual('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
      const compressed = await codec.compress(bytes);
      expect(compressed.length < bytes.length).assertTrue();
      expect(codec.decode(await codec.decompress(compressed, bytes.length))).assertEqual(text);
      const context = abilityDelegatorRegistry.getAbilityDelegator().getAppContext().getApplicationContext();
      const files = new SandboxFiles(context.filesDir, 'instrument');
      await files.initialize();
      const events = new EventStore('native-' + Date.now());
      const journal = new SessionJournal(files, events, { session: 'native-' + Date.now(),
        bundle: context.applicationInfo.name, build: 'instrument-debug', module: 'entry', startedAt: Date.now() });
      await journal.initialize();
      const archive = new IssueArchive(codec);
      const zip = await archive.create(journal.snapshot(), [{ name: 'logs.txt', data: bytes }], []);
      const restored = await archive.open(zip);
      expect(restored.manifest.bundle).assertEqual(context.applicationInfo.name);
      expect(restored.files.length).assertEqual(2);
      await journal.dispose();
    });
    it('nativeDeflateEmptyAndInvalidStreams', 0, async () => {
      const codec = new SystemArchiveCodec();
      const empty = await codec.compress(new Uint8Array(0));
      expect((await codec.decompress(empty, 0)).length).assertEqual(0);
      const source = codec.encode('native stream boundaries');
      const compressed = await codec.compress(source);
      const trailing = new Uint8Array(compressed.length + 1);
      trailing.set(compressed);
      let trailingRejected = false;
      try { await codec.decompress(trailing, source.length); } catch (_) { trailingRejected = true; }
      expect(trailingRejected).assertTrue();
      let truncatedRejected = false;
      try { await codec.decompress(compressed.slice(0, compressed.length - 1), source.length); }
      catch (_) { truncatedRejected = true; }
      expect(truncatedRejected).assertTrue();
      let sizeRejected = false;
      try { await codec.decompress(compressed, source.length - 1); } catch (_) { sizeRejected = true; }
      expect(sizeRejected).assertTrue();
    });
    it('nativeEmptyTextIssueRoundTrip', 0, async () => {
      const codec = new SystemArchiveCodec();
      const empty = codec.encode('');
      expect(empty instanceof Uint8Array).assertTrue();
      expect(empty.length).assertEqual(0);
      expect(codec.decode(empty)).assertEqual('');
      expect(await codec.digest(empty))
        .assertEqual('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
      const context = abilityDelegatorRegistry.getAbilityDelegator().getAppContext().getApplicationContext();
      const files = new SandboxFiles(context.filesDir, 'instrument_empty');
      await files.initialize();
      const id = 'empty-' + Date.now();
      const journal = new SessionJournal(files, new EventStore(id), { session: id,
        bundle: context.applicationInfo.name, build: 'instrument-debug', module: 'entry', startedAt: Date.now() });
      await journal.initialize();
      try {
        const archive = new IssueArchive(codec);
        const opened = await archive.open(await archive.create(journal.snapshot(), [{ name: 'logs.txt', data: empty }], []));
        expect(opened.files.find((file) => file.name === 'logs.txt')?.data.length).assertEqual(0);
      } finally { await journal.dispose(); }
    });
    it('nativePreferencesAndAuthorizedMutation', 0, async () => {
      const context = abilityDelegatorRegistry.getAbilityDelegator().getAppContext().getApplicationContext();
      const persistence = new PreferencesPersistence(context, 'instrument_config');
      await persistence.save('{"version":1}'); expect(await persistence.load()).assertEqual('{"version":1}');
      const store = await preferences.getPreferences(context, { name: 'quallens_instrument_data' });
      await store.put('count', 1); await store.put('auth.token', 'FAKE_TEST_VALUE'); await store.flush();
      const registry = new StorageRegistry(new EventStore('native'));
      registry.register(new PreferencesResource('prefs', 'quallens_instrument_data', 'entry', store, context, true));
      const change = await registry.prepare('prefs', 'set', 'count', '2', true);
      const result = await registry.execute(change.id, true);
      expect(result.backup.includes('FAKE_TEST_VALUE')).assertFalse();
      expect(await store.get('count', 0)).assertEqual(2);
      await registry.dispose();
      await preferences.deletePreferences(context, 'quallens_instrument_data');
    });
    it('nativeDatabaseSchemaPagingAndTableClear', 0, async () => {
      const context = abilityDelegatorRegistry.getAbilityDelegator().getAppContext().getApplicationContext();
      const store = await relationalStore.getRdbStore(context, {
        name: 'quallens_instrument.db', securityLevel: relationalStore.SecurityLevel.S1
      });
      try {
        await store.executeSql('CREATE TABLE IF NOT EXISTS checks (id INTEGER PRIMARY KEY, label TEXT)');
        await store.executeSql('DELETE FROM checks');
        await store.insert('checks', { 'id': 1, 'label': 'first' });
        await store.insert('checks', { 'id': 2, 'label': 'second' });
        const table = new DatabaseTableResource(store, { id: 'checks', database: 'instrument.db',
          table: 'checks', primaryKey: 'id', module: 'entry', writable: true });
        expect((await table.schema()).length).assertEqual(2);
        expect((await table.read({ offset: 1, limit: 1, filter: '' }))[0].key).assertEqual('2');
        expect((await table.read({ offset: 0, limit: 10, filter: '1' })).length).assertEqual(1);
        const registry = new StorageRegistry(new EventStore('native'));
        registry.register(table);
        const plan = await registry.prepare('checks', 'clear', '', '', true);
        await registry.execute(plan.id, true);
        expect((await table.read({ offset: 0, limit: 10, filter: '' })).length).assertEqual(0);
        await registry.dispose();
      } finally { await store.close(); }
    });
    it('nativeMetricsAndConsoleRestore', 0, async () => {
      const context = abilityDelegatorRegistry.getAbilityDelegator().getAppContext().getApplicationContext();
      const adapter = new SystemPerformanceAdapter(context.filesDir);
      const metrics = await adapter.sample();
      expect(metrics.pssBytes > 0).assertTrue(); expect(metrics.cpuPercent >= 0).assertTrue();
      const snapshot = await adapter.capture('instrument', false);
      expect(snapshot.format).assertEqual('summary-json');
      const seen: string[] = [];
      const restore = attachConsole((level: string, text: string) => { seen.push(level + ':' + text); });
      try { console.warn('QualLens console fixture'); } finally { restore(); }
      expect(seen.includes('warn:QualLens console fixture')).assertTrue();
    });
    it('nativeRawHeapBoundedRetention', 0, async () => {
      const context = abilityDelegatorRegistry.getAbilityDelegator().getAppContext().getApplicationContext();
      const scope = 'instrument' + Date.now(), prefix = 'quallens-heap-' + scope + '-';
      const adapter = new SystemPerformanceAdapter(context.filesDir, scope);
      const files = new SandboxFiles(context.filesDir, 'instrument_heap');
      await files.initialize();
      const outcomes: string[] = [];
      let retainedCount: number = 0;
      try {
        for (let index = 0; index < 4; index++) {
          const started = Date.now();
          retainedCount = Math.min(2, retainedCount);
          try {
            const captured = await adapter.capture('native boundary test', true);
            expect(captured.raw).assertTrue();
            expect(captured.format).assertEqual('heapsnapshot');
            const stat = await fileIo.stat(captured.path);
            expect(stat.size > 0 && stat.size <= 33554432).assertTrue();
            const snapshot = JSON.parse(await fileIo.readText(captured.path)) as HeapDocument;
            expect(snapshot.snapshot.node_count > 0 && snapshot.snapshot.edge_count > 0).assertTrue();
            expect(snapshot.nodes.length > 0 && snapshot.edges.length > 0 && snapshot.strings.length > 0).assertTrue();
            outcomes.push('captured:' + stat.size + ':' + (Date.now() - started));
            retainedCount++;
          } catch (error) {
            // A VM larger than the frozen limit must reject and remove its output.
            expect((error as Error).message).assertEqual('HEAP_FILE_LIMIT_32MIB');
            outcomes.push('HEAP_FILE_LIMIT_32MIB:' + (Date.now() - started));
          }
          const retained = (await fileIo.listFile(context.filesDir)).filter(name => name.startsWith(prefix));
          expect(retained.length <= 3).assertTrue();
          for (const name of retained) {
            const stat = await fileIo.lstat(context.filesDir + '/' + name);
            expect(stat.isFile() && !stat.isSymbolicLink() && stat.size > 0 && stat.size <= 33554432).assertTrue();
          }
          expect(retained.length).assertEqual(retainedCount);
        }
        await files.write('heap-contract.json', JSON.stringify(outcomes));
      } finally {
        for (const name of (await fileIo.listFile(context.filesDir)).filter(name => name.startsWith(prefix))) {
          await fileIo.unlink(context.filesDir + '/' + name);
        }
      }
    });
  });
}
