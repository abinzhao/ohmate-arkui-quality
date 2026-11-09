import { GovernanceAnalysis, record, list, string } from './model.js';
import { StaticFlow, type FlowSite } from './static-flow.js';

// These are capability entry points, not proof that the call itself reads personal data.
const routes: [RegExp, string, string][] = [
  [/^(?:@kit\.CameraKit:camera|@ohos\.multimedia\.camera)\.getCameraManager$/, 'CAMERA', '相机管理入口；使用相机输入前核验授权'],
  [/^(?:@kit\.NetworkKit:http|@ohos\.net\.http)\.createHttp$/, 'INTERNET', 'HTTP对象入口；发起请求时需要声明网络权限'],
  [/^(?:@kit\.LocationKit:geoLocationManager|@ohos\.geoLocationManager)\.(getCurrentLocation|on)$/, 'LOCATION', '定位入口；近似/精确权限组合及订阅事件需按调用参数复核'],
  [/^(?:@kit\.BackgroundTasksKit:backgroundTaskManager|@ohos\.resourceschedule\.backgroundTaskManager)\.startBackgroundRunning$/, 'KEEP_BACKGROUND_RUNNING', '持续后台任务']
];
function localPrivacyFlows(a: GovernanceAnalysis) {
  const flows: { file: string; sourceFile: string; source: string; sourceLine: number; sink: string; sinkLine: number; path: FlowSite[] }[] = [];
  if (!a.parser) return flows;
  const location = /^(?:@kit\.LocationKit:geoLocationManager|@ohos\.geoLocationManager)\.getCurrentLocation$/;
  const http = /^(?:@kit\.NetworkKit:http|@ohos\.net\.http)\.createHttp$/;
  const seen = new Set<string>();
  new StaticFlow(a, api => location.test(api) || http.test(api)).calls(call => {
    const sink = /^(?:@kit\.CoreFileKit:fileIo|@ohos\.file\.fs)\.write(?:Sync)?$/.test(call.api ?? '') ? 'file-write' :
      call.node.expression.name?.text === 'request' && call.receiver.some(o => http.test(o.api)) ? 'http-request' : undefined;
    if (!sink) return;
    for (const source of (sink === 'file-write' ? call.args.slice(1) : call.args).flat().filter(o => location.test(o.api))) {
      const key = JSON.stringify([source.site, call.site, sink, source.path]);
      if (seen.has(key)) continue;
      seen.add(key);
      if (flows.length >= 1000) { a.missing('隐私数据流达到1000条上限'); return; }
      flows.push({ file: call.site.file, sourceFile: source.site.file, source: source.api, sourceLine: source.site.line,
        sink, sinkLine: call.site.line, path: source.path });
      a.add(a.files.find(f => f.file === call.site.file)!, 'PRIVACY-DATA-FLOW-REVIEW',
        `定位结果存在流向${sink === 'file-write' ? '文件写入' : '网络请求'}的静态路径`,
        '核对必要性、授权、用途披露与数据最小化；辅助调用路径不证明实际执行、数据值或越权。', call.node, 0.7);
    }
  });
  return flows;
}
export function analyzePrivacy(a: GovernanceAnalysis) {
  const definitions = new Map<string, Record<string, unknown>>();
  if (a.input.permissionDefinitions) for (const p of list(record(a.input.permissionDefinitions).definePermissions)) {
    const item = record(p); definitions.set(string(item.name), item);
  } else a.missing('当前 SDK 权限定义不可用；权限名称、授权类型与版本未核验');
  const declarations: { file: string; module: string; name: string; grantMode: string; reason: string; since: string }[] = [];
  for (const snapshot of a.files.filter(f => f.file.endsWith('/src/main/module.json5'))) {
    const value = a.json(snapshot); if (!value) continue;
    const module = record(value.module), owner = snapshot.file.slice(0, -'/src/main/module.json5'.length);
    for (const raw of list(module.requestPermissions ?? [])) {
      const permission = record(raw), name = string(permission.name), definition = definitions.get(name);
      const reason = typeof permission.reason === 'string' ? permission.reason : '';
      declarations.push({ file: snapshot.file, module: owner, name, grantMode: String(definition?.grantMode ?? 'unknown'),
        reason, since: String(definition?.since ?? 'unknown') });
      if (definitions.size && !definition) a.add(snapshot, 'PRIVACY-UNKNOWN-PERMISSION',
        `${name} 不在当前 SDK 权限清单`, '核对拼写、目标版本和系统应用资格，不根据错误码推断。');
      if (definition?.grantMode === 'user_grant' && (!reason || !permission.usedScene))
        a.add(snapshot, 'PRIVACY-REASON-MISSING', `${name} 缺少授权用途或使用场景`, '核对 reason 资源及 usedScene，向用户说明实际用途。');
      if (a.input.targetApi && definition && parseInt(String(definition.since)) > a.input.targetApi)
        a.add(snapshot, 'PRIVACY-VERSION', `${name} 首次支持版本高于所选目标 API`, '核对编译/目标 API 与最低系统上的降级路径。');
      if (reason.startsWith('$string:')) {
        const key = reason.slice(8), sources = a.files.filter(f => f.file.startsWith(`${owner}/src/main/resources/base/element/`));
        if (!sources.some(f => { const entries = a.json(f)?.string; return Array.isArray(entries) && entries.some(e => e?.name === key && typeof e.value === 'string' && e.value.trim()); }))
          a.add(snapshot, 'PRIVACY-REASON-RESOURCE', `${name} 的用途资源 ${key} 未找到`, '补充 base 字符串与目标语言，复验授权弹窗。');
      }
    }
  }
  const calls: { file: string; line: number; api: string; permission: string; basis: string; declaration: string }[] = [];
  const grants: { file: string; line: number }[] = [];
  for (const { snapshot, ast } of a.sources) {
    const imports = a.imports(ast), k = a.parser!.SyntaxKind;
    a.walk(ast, n => {
      if (n.kind !== k.CallExpression) return;
      const api = a.api(n, imports), owner = snapshot.file.split('/src/')[0];
      // Track actual access-control factories separately; an arbitrary method named requestPermissions is not accepted.
      if (api === '@kit.AbilityKit:abilityAccessCtrl.createAtManager' || api === '@ohos.abilityAccessCtrl.createAtManager')
        grants.push({ file: snapshot.file, line: ast.getLineAndCharacterOfPosition(n.getStart()).line + 1 });
      const route = routes.find(([pattern]) => api && pattern.test(api));
      if (!route || !api) return;
      const permission = `ohos.permission.${route[1]}`, declaration = declarations.find(d => d.module === owner && d.name === permission);
      calls.push({ file: snapshot.file, line: ast.getLineAndCharacterOfPosition(n.getStart()).line + 1,
        api, permission, basis: route[2], declaration: declaration?.file ?? '待核对所属 HAP 声明' });
      if (!declaration) a.add(snapshot, 'PRIVACY-DECLARATION-REVIEW', `检测到 ${route[2]}，未在同模块见 ${permission}`,
        '沿实际调用检查消费 HAP 权限；HAR 的权限由消费模块声明。此处是入口线索，不证明发生越权。', n, 0.65);
    });
  }
  for (const d of declarations.filter(d => d.grantMode === 'user_grant')) {
    const snapshot = a.files.find(f => f.file === d.file)!;
    a.add(snapshot, 'PRIVACY-GRANT-UNVERIFIED', `${d.name} 的授权检查与拒绝/撤回路径尚未确认`,
      '逐项验证允许、拒绝、撤回及再次进入；创建授权管理对象不等于处理了授权结果。', undefined, 0.65);
  }
  const disclosed = new Set<string>();
  if (a.input.report !== undefined) {
    const report = record(a.input.report);
    if (report.schema !== 'quallens.privacy/1') throw Error('GOVERNANCE_PRIVACY_SCHEMA');
    for (const raw of list(report.disclosures)) {
      const item = record(raw); disclosed.add(string(item.permission)); string(item.purpose);
    }
  }
  for (const d of declarations) if (!disclosed.has(d.name)) a.missing(`${d.name}：未取得用途披露资料`);
  const dataFlows = localPrivacyFlows(a);
  a.result.details = { declarations, calls, grantFactories: grants, dataFlows };
  a.section('权限声明', ['权限', '授权类型', '首次版本', '用途', '模块'], declarations.map(d => [d.name, d.grantMode, d.since, d.reason || '缺失', d.module]));
  a.section('调用线索', ['源码', '行', '能力入口', '关联权限', '依据'], calls.map(c => [c.file, c.line, c.api, c.permission, c.basis]));
  a.section('数据流路径', ['入口源码', '入口行', '流向源码', '调用行', '流向', '辅助调用'],
    dataFlows.map(f => [f.sourceFile, f.sourceLine, f.file, f.sinkLine, f.sink, f.path.map(p => `${p.file}:${p.line}`).join(' → ') || '局部']));
  a.missing('数据流覆盖定位到HTTP/文件的常量、参数、返回值与相对导入辅助函数；重赋值、对象修改、动态分派、回调时序及其他来源需复核。未执行授权交互');
}
