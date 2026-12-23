import { beforeAll, describe, expect, it } from '@ohos/hypium';
import { abilityDelegatorRegistry } from '@kit.TestKit';
import { createDemoHttpAdapter } from '../../../main/ets/DemoHttpAdapter';
import { Adapter, KitModule, Request, Response } from '../../../main/ets/HostContract';

const ORIGIN = 'http://127.0.0.1:18767';
const MOCK_BODY = 'QL_DEVICE_FALLBACK';
const SUITE = 'QualLensRealTransportFallback';

interface Outcome {
  id: string;
  error: string;
}

interface HarEntryEvidence {
  _id: string;
  _source: string;
  _originalError: string;
  _mockRuleId: string;
}

interface HarLog {
  entries: HarEntryEvidence[];
}

interface HarEvidence {
  log: HarLog;
}

interface RequestRecord {
  id: string;
  source: string;
  originalError: string;
  mockRuleId: string;
  stale: boolean;
  response: Response;
}

// 与 Demo 动态接入的边界一致，测试只声明需要观察的网络方法。
interface FallbackNetwork {
  registerAdapter(adapter: Adapter): () => void;
  request(request: Request): Promise<RequestRecord>;
}

function requestFor(adapter: Adapter, path: string): Request {
  return { adapterId: adapter.id, interfaceId: 'test.failure', url: ORIGIN + path, method: 'GET',
    headers: [], body: '', traceId: 'device-fallback' };
}

async function runRound(kind: string, fallback: boolean, expectedError: string): Promise<string> {
  const token = Date.now();
  const kit = await import('@quallens/debug-kit');
  const context = abilityDelegatorRegistry.getAbilityDelegator().getAppContext();
  const configuration = new kit.Configuration('test', new kit.PreferencesPersistence(context, 'device-fallback-' + kind));
  configuration.registerEnvironment({ id: 'test', label: '设备回环', values: [] });
  configuration.registerFlag({ key: 'mock.enabled', label: 'Mock', defaultValue: true, effect: 'hot' });
  configuration.registerFlag({ key: 'mock.fallback', label: '回退', defaultValue: fallback, effect: 'hot' });
  await configuration.initialize();
  const network = new kit.Network(configuration, new kit.EventStore('device-fallback'));
  const transport = network as FallbackNetwork;
  const adapter = createDemoHttpAdapter(kit as KitModule, [ORIGIN]);
  transport.registerAdapter(adapter);
  const route = '/' + kind + '/' + token;
  const request = requestFor(adapter, route + '/request');
  try {
    const pending = transport.request(request).then((result: RequestRecord): Outcome => {
      return { id: result.id, error: '' };
    }, (error: Error): Outcome => {
      return { id: '', error: error.message };
    });
    // 必须先收到服务端确认，才允许规则入库；确保普通 Mock 预匹配已经结束。
    const seen = await adapter.send(requestFor(adapter, route + '/seen'), 'control-seen');
    expect(seen.status).assertEqual(200);
    expect(seen.body).assertEqual('seen');
    const rule = new kit.MockRule();
    if (expectedError) {
      rule.id = 'transport-fallback';
      rule.name = '连接断开后回退';
      rule.match = { interfaceId: request.interfaceId, method: request.method, urlPattern: request.url };
      rule.fallbackErrors = [expectedError];
      rule.response = { status: 209, headers: [], body: MOCK_BODY };
      rule.maxHits = 1;
      network.upsertMockRule(rule);
    }
    const drop = await adapter.send(requestFor(adapter, route + '/drop'), 'control-drop');
    expect(drop.status).assertEqual(200);
    expect(drop.body).assertEqual('dropped');
    const outcome = await pending;
    const records = network.records();
    expect(records.length).assertEqual(1);
    const record = records[0];
    const har = JSON.parse(network.exportHar()) as HarEvidence;
    expect(har.log.entries.length).assertEqual(1);
    const entry = har.log.entries[0];
    console.info('QL_DEVICE_EVIDENCE ' + JSON.stringify(record));
    expect(entry._id).assertEqual(record.id);
    expect(entry._source).assertEqual(record.source);
    expect(entry._originalError).assertEqual(record.originalError);
    expect(entry._mockRuleId).assertEqual(record.mockRuleId);
    expect(record.stale).assertFalse();
    if (fallback) {
      expect(outcome.error).assertEqual('');
      expect(outcome.id).assertEqual(record.id);
      expect(record.source).assertEqual('fallback');
      expect(record.originalError).assertEqual(expectedError);
      expect(record.mockRuleId).assertEqual(rule.id);
      expect(record.response.status).assertEqual(209);
      expect(record.response.body).assertEqual(MOCK_BODY);
      expect(network.listMockRules()[0].hits).assertEqual(1);
    } else {
      expect(record.source).assertEqual('network');
      expect(record.mockRuleId).assertEqual('');
      expect(outcome.error).assertEqual(record.originalError);
      expect(/^HTTP_(RCP_)?[0-9]+(:|$)/.test(outcome.error)).assertTrue();
      if (expectedError) {
        expect(outcome.error).assertEqual(expectedError);
        expect(network.listMockRules()[0].hits).assertEqual(0);
      }
    }
    return record.originalError;
  } finally {
    network.dispose();
    await configuration.dispose();
  }
}

export default function networkFallbackSuite(): void {
  const classes = abilityDelegatorRegistry.getArguments().parameters['-s class'] ?? '';
  if (!classes.split(',').some((item: string): boolean => item === SUITE || item.startsWith(SUITE + '#'))) {
    return;
  }
  describe(SUITE, () => {
    let transportError = '';
    beforeAll(async () => {
      // 先在同一设备和适配器采集真实错误；规则仅匹配该实际错误，避免写死不同系统的错误文案。
      transportError = await runRound('probe', false, '');
    });
    it('keepsTransportErrorWhenFallbackDisabled', 0, async () => {
      expect(transportError.length > 0).assertTrue();
      await runRound('disabled', false, transportError);
    });
    it('hitsMockAfterFixtureDropsRealConnection', 0, async () => {
      expect(transportError.length > 0).assertTrue();
      await runRound('enabled', true, transportError);
    });
  });
}
