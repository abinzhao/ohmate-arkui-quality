import { describe, it, expect } from '@ohos/hypium';
import {
  Configuration, ConfigPersistence, EventStore, Network, NetworkAdapter, NetworkRequest, NetworkResponse,
  RuntimeLifecycle, RuntimeWork, MockDefinition
} from '../../../../Index';

class BusinessPersistence implements ConfigPersistence {
  value: string = '';
  async load(): Promise<string> { return this.value; }
  async save(value: string): Promise<void> { this.value = value; }
}
class BusinessAdapter implements NetworkAdapter {
  id: string = 'business';
  allowedOrigins: string[] = ['https://business.invalid'];
  calls: number = 0;
  cancellations: number = 0;
  pending: boolean = false;
  completion: ((value: NetworkResponse) => void) | undefined = undefined;
  async send(request: NetworkRequest, requestId: string): Promise<NetworkResponse> {
    this.calls++;
    if (this.pending) { return new Promise<NetworkResponse>((resolve) => { this.completion = resolve; }); }
    const response: NetworkResponse = { status: 200, headers: [], body: 'real-adapter-path' };
    return response;
  }
  cancel(requestId?: string): void { this.cancellations++; }
  finish(): void {
    const response: NetworkResponse = { status: 200, headers: [], body: 'late-adapter-result' };
    this.completion?.(response);
  }
}
class BusinessWork implements RuntimeWork {
  id: string = 'business';
  started: number = 0;
  stopped: number = 0;
  released: number = 0;
  async start(): Promise<void> { this.started++; }
  async stop(): Promise<void> { this.stopped++; }
  async dispose(): Promise<void> { this.released++; }
}
async function config(persistence: BusinessPersistence): Promise<Configuration> {
  const result = new Configuration('local', persistence);
  result.registerEnvironment({ id: 'local', label: 'Local', values: [{ key: 'mock.enabled', value: false }, { key: 'mock.fallback', value: false }] });
  result.registerEnvironment({ id: 'offline', label: 'Offline', values: [{ key: 'mock.enabled', value: true }, { key: 'mock.fallback', value: false }] });
  result.registerFlag({ key: 'mock.enabled', label: 'Mock', defaultValue: false, effect: 'hot' });
  result.registerFlag({ key: 'mock.fallback', label: 'Fallback', defaultValue: false, effect: 'hot' });
  result.registerFlag({ key: 'business.restart', label: 'Restart', defaultValue: 1, effect: 'restart' });
  result.registerFlag({ key: 'business.launch', label: 'Launch', defaultValue: 1, effect: 'next-launch' });
  await result.initialize(); return result;
}
function request(): NetworkRequest {
  const value: NetworkRequest = { adapterId: 'business', interfaceId: 'items', url: 'https://business.invalid/items',
    method: 'GET', headers: [], body: '', traceId: 'business-test' };
  return value;
}
async function rejected(operation: Promise<void>): Promise<boolean> {
  try { await operation; return false; } catch (_) { return true; }
}
export default function deviceBusinessTest(): void {
  describe('DeviceBusinessTest', () => {
    it('configurationRestoresHotAndEnvironmentOverrides', 0, async () => {
      const persistence = new BusinessPersistence(); const first = await config(persistence);
      try {
        await first.setEnvironmentValue('offline', 'mock.enabled', false);
        await first.switchEnvironment('offline'); expect(first.get('mock.enabled')).assertFalse();
        await first.setFlag('mock.enabled', true); expect(first.get('mock.enabled')).assertTrue();
        await first.setEnabled(true);
      } finally { await first.dispose(); }
      const restored = await config(persistence);
      try { expect(restored.getCurrentConfig().environment).assertEqual('offline'); expect(restored.get('mock.enabled')).assertTrue(); expect(restored.getCurrentConfig().enabled).assertTrue(); }
      finally { await restored.dispose(); }
    });
    it('configurationRebuildAppliesRestartAndKeepsNextLaunchPending', 0, async () => {
      const persistence = new BusinessPersistence(); const current = await config(persistence);
      try {
        await current.setFlag('business.restart', 2); await current.setFlag('business.launch', 3);
        expect(current.get('business.restart')).assertEqual(1); expect(current.get('business.launch')).assertEqual(1);
        expect(current.getCurrentConfig().restart.length).assertEqual(1); expect(current.getCurrentConfig().pending.length).assertEqual(1);
      } finally { await current.dispose(); }
      const next = await config(persistence);
      try { expect(next.get('business.restart')).assertEqual(2); expect(next.get('business.launch')).assertEqual(1); expect(next.getCurrentConfig().pending.length).assertEqual(1); }
      finally { await next.dispose(); }
    });
    it('configurationRejectsUnknownFlagsAndRestoresDefaults', 0, async () => {
      const current = await config(new BusinessPersistence());
      try {
        expect(await rejected(current.setFlag('missing', true))).assertTrue();
        await current.setFlag('mock.enabled', true); await current.restoreDefaults(); expect(current.get('mock.enabled')).assertFalse();
      } finally { await current.dispose(); }
    });
    it('networkSelectsMockWithoutCallingAdapter', 0, async () => {
      const current = await config(new BusinessPersistence()); const network = new Network(current, new EventStore('business'));
      const adapter = new BusinessAdapter(); network.registerAdapter(adapter);
      const mock: MockDefinition = { interfaceId: 'items', scenario: 'empty', response: { status: 200, headers: [], body: '[]' }, fallbackErrors: [] };
      try {
        network.registerMock(mock); network.selectScenario('items', 'empty'); await current.setFlag('mock.enabled', true);
        const result = await network.request(request()); expect(result.source).assertEqual('mock'); expect(result.response.body).assertEqual('[]'); expect(adapter.calls).assertEqual(0);
      } finally { network.dispose(); await current.dispose(); }
    });
    it('networkRejectsUnregisteredOrigins', 0, async () => {
      const current = await config(new BusinessPersistence()); const network = new Network(current, new EventStore('business'));
      const adapter = new BusinessAdapter(); network.registerAdapter(adapter); const input = request(); input.url = 'https://unregistered.invalid/items';
      try { expect(await rejected(network.request(input).then((): void => {}))).assertTrue(); expect(adapter.calls).assertEqual(0); }
      finally { network.dispose(); await current.dispose(); }
    });
    it('networkPauseDoesNotRecordOrApplyMock', 0, async () => {
      const current = await config(new BusinessPersistence()); const network = new Network(current, new EventStore('business'));
      const adapter = new BusinessAdapter(); network.registerAdapter(adapter);
      try {
        const mock: MockDefinition = { interfaceId: 'items', scenario: 'paused', response: { status: 200, headers: [], body: 'mock' }, fallbackErrors: [] };
        network.registerMock(mock); network.selectScenario('items', 'paused'); await current.setFlag('mock.enabled', true);
        network.setCollecting(false); const result = await network.request(request()); expect(result.response.status).assertEqual(200);
        expect(network.records().length).assertEqual(0); expect(adapter.calls).assertEqual(1);
      } finally { network.dispose(); await current.dispose(); }
    });
    it('networkLateResultIsStaleAfterConfigurationChange', 0, async () => {
      const current = await config(new BusinessPersistence()); const network = new Network(current, new EventStore('business'));
      const adapter = new BusinessAdapter(); adapter.pending = true; network.registerAdapter(adapter);
      try {
        const pending = network.request(request()); await current.setFlag('mock.enabled', true); adapter.finish();
        const result = await pending; expect(result.stale).assertTrue();
      } finally { adapter.finish(); network.dispose(); await current.dispose(); }
    });
    it('networkUnregisterCancelsAndRejectsLateResult', 0, async () => {
      const current = await config(new BusinessPersistence()); const network = new Network(current, new EventStore('business'));
      const adapter = new BusinessAdapter(); adapter.pending = true; const unregister = network.registerAdapter(adapter);
      try {
        const pending = rejected(network.request(request()).then((): void => {})); unregister(); adapter.finish();
        expect(await pending).assertTrue(); expect(adapter.cancellations > 0).assertTrue();
      } finally { adapter.finish(); network.dispose(); await current.dispose(); }
    });
    it('logsBoundRetentionAndPause', 0, () => {
      const events = new EventStore('business', () => 10000, 3, 1024);
      for (let index = 0; index < 8; index++) { events.log('info', 'business', 'line-' + index); }
      expect(events.logs().length).assertEqual(3); events.collecting = false; events.log('info', 'business', 'ignored'); expect(events.logs().length).assertEqual(3);
    });
    it('lifecycleSerializesAndReleasesExactlyOnce', 0, async () => {
      const lifecycle = new RuntimeLifecycle(true, new EventStore('business')); const work = new BusinessWork(); lifecycle.register(work);
      await Promise.all([lifecycle.setRunning(true), lifecycle.setRunning(true)]); expect(work.started).assertEqual(1);
      await lifecycle.setRunning(false); expect(work.stopped).assertEqual(1);
      await Promise.all([lifecycle.dispose(), lifecycle.dispose()]); expect(work.released).assertEqual(1); expect(lifecycle.status).assertEqual('disposed');
    });
  });
}
