import { GovernanceAnalysis, record, list, string, count } from './model.js';
import type { AstNode } from '../parser.js';
import { stableHash, contentHash, type TextSnapshot } from '@quallens/contracts';
import { analyzeTrace } from '../deep/trace.js';
import { nativeLifecycle } from './native-lifecycle.js';
import { StaticFlow, type FlowSite } from './static-flow.js';
import { resourceEvents } from './resource-events.js';

const factories: [RegExp, string, string][] = [
  [/^(?:@kit\.NetworkKit:http|@ohos\.net\.http)\.createHttp$/, 'HTTP请求', 'destroy'],
  [/^(?:@kit\.CoreFileKit:fileIo|@ohos\.file\.fs)\.open(?:Sync)?$/, '文件句柄', 'close'],
  [/^(?:@kit\.ImageKit:image|@ohos\.multimedia\.image)\.createImageSource$/, '图片源', 'release'],
  [/^(?:@kit\.ImageKit:image|@ohos\.multimedia\.image)\.createPixelMap(?:Sync)?$/, '像素图', 'release'],
  [/^(?:@kit\.MediaKit:media|@ohos\.multimedia\.media)\.create(?:AVPlayer|AVRecorder|SoundPool)$/, '媒体资源', 'release']
];
export function analyzeLifecycle(a: GovernanceAnalysis) {
  const resources: { file: string; line: number; column: number; kind: string; handle: string; releaseSites: number[]; releaseLocations: FlowSite[] }[] = [];
  const helperReleases = new Map<AstNode, FlowSite[]>();
  if (a.parser) new StaticFlow(a, api => factories.some(([pattern]) => pattern.test(api)) ||
    ['setInterval', 'setTimeout'].includes(api)).calls(call => {
    const expr = call.node.expression.getText(), name = call.node.expression.name?.text;
    const fileClose = /^(?:@kit\.CoreFileKit:fileIo|@ohos\.file\.fs)\.close(?:Sync)?$/.test(call.api ?? '');
    const timerClose = ['clearInterval', 'clearTimeout'].includes(expr) && !a.shadowed(expr, call.node);
    const origins = fileClose || timerClose ? call.args[0] ?? [] : call.receiver;
    for (const origin of origins) {
      const factory = factories.find(([pattern]) => pattern.test(origin.api));
      const matches = factory ? factory[1] === '文件句柄' ? fileClose : name === factory[2] :
        timerClose && expr === (origin.api === 'setInterval' ? 'clearInterval' : 'clearTimeout');
      if (!matches) continue;
      const sites = helperReleases.get(origin.node) ?? [];
      if (!sites.some(s => s.file === call.site.file && s.line === call.site.line && s.column === call.site.column)) sites.push(call.site);
      helperReleases.set(origin.node, sites);
    }
  });
  const resultSets: { file: string; line: number; handle: string; closed: boolean }[] = [];
  for (const { snapshot, ast } of a.sources) {
    const k = a.parser!.SyntaxKind, imports = a.imports(ast), calls: AstNode[] = [];
    a.walk(ast, n => { if (n.kind === k.CallExpression) calls.push(n); });
    const owner = (n: AstNode) => {
      for (let p = n.parent; p; p = p.parent) if ([k.ClassDeclaration, k.StructDeclaration].includes(p.kind)) return p;
      for (let p = n.parent; p; p = p.parent) if ([k.FunctionDeclaration, k.ArrowFunction, k.FunctionExpression].includes(p.kind)) return p;
      return ast;
    };
    const bound = (n: AstNode): string => {
      let p = n;
      while (p.parent?.kind === k.AwaitExpression || p.parent?.kind === k.ParenthesizedExpression) p = p.parent;
      if (p.parent?.kind === k.VariableDeclaration) return p.parent.name.getText();
      if (p.parent?.kind === k.PropertyDeclaration) return `this.${p.parent.name.getText()}`;
      if (p.parent?.kind === k.BinaryExpression && p.parent.operatorToken.kind === k.EqualsToken) return p.parent.left.getText();
      return '';
    };
    const localBinding = (name: string, n: AstNode): AstNode => {
      for (let p = n.parent; p; p = p.parent) {
        const parameter = p.parameters?.find((arg: AstNode) => arg.name?.text === name);
        if (parameter) return parameter;
        for (const s of p.statements ?? []) if (s.kind === k.VariableStatement) {
          const declaration = s.declarationList.declarations.find((d: AstNode) => d.name?.text === name);
          if (declaration) return declaration;
        }
      }
      return undefined;
    };
    const rdbStores = new Set<string>();
    for (const n of calls) {
      const api = a.api(n, imports);
      if (api && /relationalStore\.getRdbStore$/.test(api)) {
        const handle = bound(n);
        if (handle) rdbStores.add(handle);
      }
    }
    for (const n of calls) {
      const api = a.api(n, imports), expr = n.expression.getText(), scope = owner(n);
      if (rdbStores.size && n.expression?.kind === k.PropertyAccessExpression &&
        ['query', 'querySql'].includes(n.expression.name?.text) &&
        rdbStores.has(n.expression.expression.getText())) {
        const handle = bound(n);
        if (handle) {
          const closed = calls.some(c => c !== n && owner(c) === scope &&
            c.expression?.kind === k.PropertyAccessExpression && c.expression.name?.text === 'close' &&
            c.expression.expression.getText() === handle);
          const position = ast.getLineAndCharacterOfPosition(n.getStart());
          resultSets.push({ file: snapshot.file, line: position.line + 1, handle, closed });
          if (!closed)
            a.add(snapshot, 'RESOURCE-RESULTSET-UNPAIRED', `RDB ResultSet ${handle} 未见同作用域 close()`,
              '在读取完成后关闭 ResultSet；跨函数返回、回调持有和异常分支需人工复核。静态候选不能单独证明游标泄漏。', n, 0.65);
        }
      }
      const timer = ['setInterval', 'setTimeout'].includes(expr) && !imports.has(expr) && !a.shadowed(expr, n);
      const factory = factories.find(([pattern]) => api && pattern.test(api));
      const subscribe = api && /^(?:@kit\.BasicServicesKit:emitter|@ohos\.events\.emitter|@kit\.SensorServiceKit:sensor|@ohos\.sensor)\.on$/.test(api);
      if (!timer && !factory && !subscribe) continue;
      const handle = subscribe ? n.arguments.map((arg: AstNode) => arg.getText()).join(',') : bound(n);
      const kind = timer ? expr === 'setInterval' ? '周期定时器' : '延时回调' : subscribe ? '事件订阅' : factory![1];
      const release = timer ? expr === 'setInterval' ? 'clearInterval' : 'clearTimeout' : factory?.[2];
      const matched = handle ? calls.filter(c => {
        if (owner(c) !== scope || c === n) return false;
        if (!subscribe && !handle.startsWith('this.') && (!localBinding(handle, n) || localBinding(handle, n) !== localBinding(handle, c))) return false;
        if (timer) return c.expression.getText() === release && !a.shadowed(release!, c) && c.arguments[0]?.getText() === handle;
        if (subscribe) return a.api(c, imports) === api!.replace(/\.on$/, '.off') &&
          c.arguments.length === n.arguments.length && c.arguments.every((arg: AstNode, i: number) =>
            [k.Identifier, k.PropertyAccessExpression, k.NumericLiteral, k.StringLiteral].includes(arg.kind) && arg.getText() === n.arguments[i]?.getText());
        if (factory![1] === '文件句柄') return /^(?:@kit\.CoreFileKit:fileIo|@ohos\.file\.fs)\.close(?:Sync)?$/.test(a.api(c, imports) ?? '') &&
          [handle, `${handle}.fd`].includes(c.arguments[0]?.getText());
        return c.expression?.kind === k.PropertyAccessExpression && c.expression.name.text === release && c.expression.expression.getText() === handle;
      }) : [];
      const releaseLocations = [...(helperReleases.get(n) ?? [])];
      for (const c of matched) {
        const position = ast.getLineAndCharacterOfPosition(c.getStart()), line = position.line + 1, column = position.character + 1;
        if (!releaseLocations.some(s => s.file === snapshot.file && s.line === line && s.column === column))
          releaseLocations.push({ file: snapshot.file, line, column });
      }
      const position = ast.getLineAndCharacterOfPosition(n.getStart());
      const item = { file: snapshot.file, line: position.line + 1, column: position.character + 1, kind,
        handle: handle || '未保存/所有权未知', releaseLocations,
        releaseSites: releaseLocations.filter(s => s.file === snapshot.file).map(s => s.line) };
      resources.push(item);
      if (!releaseLocations.length) a.add(snapshot, 'RESOURCE-UNPAIRED', `${kind} 未见同归属、同句柄释放`,
        '核对退出、异常、取消和重复进入路径；跨函数转移所有权或一次性回调需要人工确认。静态候选不能单独证明泄漏。', n, 0.7);
      if (handle && resources.filter(r => r.file === item.file && r.handle === handle && r.kind === kind).length > 1)
        a.add(snapshot, 'RESOURCE-REASSIGN-REVIEW', `${kind} 多处写入同名句柄`, '检查旧资源是否释放后才覆盖，防止重复注册丢失句柄。', n, 0.6);
    }
  }
  a.result.details = { resources, nativeResources: nativeLifecycle(a) };
  a.section('资源申请与释放', ['源码', '申请行', '资源', '句柄', '释放位置'],
    resources.map(r => [r.file, r.line, r.kind, r.handle, r.releaseLocations.map(s => `${s.file}:${s.line}`).join(',') || '未见']));
  if (resultSets.length)
    a.section('RDB ResultSet', ['源码', '查询行', '句柄', 'close'], resultSets.map(r => [r.file, r.line, r.handle, r.closed ? '已见' : '未见']));
  a.missing('配对只表示可能的释放位置，不证明每次申请、全部分支都释放；辅助函数支持常量别名/参数/返回值，异步回调、对象修改、动态分派与Native所有权需人工复核');
  a.missing('RDB ResultSet 只检查同一函数/结构体内绑定到 query/querySql 返回值并调用 close() 的路径；跨函数所有权、回调持有和异常分支需人工复核');
  if (a.input.report === undefined) a.missing('未提供同场景 Heap/FD/运行记录，无法验证动态持有及释放效果');
  else {
    const r = record(a.input.report);
    if (r.schema === 'quallens.resources/2') { resourceEvents(a, r, resources); return; }
    if (r.schema !== 'quallens.resources/1') throw Error('GOVERNANCE_RESOURCE_SCHEMA');
    const hashes = record(r.sourceHashes), observations = list(r.observations).map(raw => {
      const item = record(raw), file = string(item.file), source = a.files.find(f => f.file === file);
      if (!source || source.contentHash !== hashes[file]) throw Error('GOVERNANCE_RESOURCE_STALE');
      return { file, kind: string(item.kind), before: count(item.before), after: count(item.after),
        iterations: count(item.iterations), waitMs: count(item.waitMs), gc: string(item.gc) };
    });
    a.result.details.observations = observations;
    a.section('运行持有记录', ['源码', '资源', '操作前', '操作后', '轮数', '等待毫秒', 'GC条件'],
      observations.map(o => [o.file, o.kind, o.before, o.after, o.iterations, o.waitMs, o.gc]));
    a.result.notes.push('运行数据由调用者导入；数量差值不证明与某个静态调用点有因果关系。');
  }
}
export function analyzePower(a: GovernanceAnalysis) {
  const activities: { file: string; line: number; api: string }[] = [];
  // 后台任务以模块级 stop 结束，句柄配对机制不适用；按能力族统计全局停止调用。
  const starts: { snapshot: TextSnapshot; node: AstNode; api: string; family: 'continuous' | 'suspend' }[] = [];
  const stops = new Set<'continuous' | 'suspend'>();
  for (const { snapshot, ast } of a.sources) {
    const imports = a.imports(ast), k = a.parser!.SyntaxKind;
    a.walk(ast, n => {
      if (n.kind !== k.CallExpression) return;
      const api = a.api(n, imports), expr = n.expression.getText();
      if (api && /\.(?:startBackgroundRunning|requestSuspendDelay)$/.test(api))
        starts.push({ snapshot, node: n, api, family: api.endsWith('requestSuspendDelay') ? 'suspend' : 'continuous' });
      if (api && /\.(?:stopBackgroundRunning|cancelSuspendDelay)$/.test(api))
        stops.add(api.endsWith('cancelSuspendDelay') ? 'suspend' : 'continuous');
      if (expr === 'setInterval' && !a.shadowed(expr, n) || api && (
        /^(?:@kit\.BackgroundTasksKit:backgroundTaskManager|@ohos\.resourceschedule\.backgroundTaskManager)\.(startBackgroundRunning|requestSuspendDelay|applyEfficiencyResources)$/.test(api) ||
        /^(?:@kit\.LocationKit:geoLocationManager|@ohos\.geoLocationManager|@kit\.SensorServiceKit:sensor|@ohos\.sensor)\.(on|getCurrentLocation)$/.test(api) ||
        /^(?:@kit\.NetworkKit:http|@ohos\.net\.http)\.createHttp$/.test(api))) {
        activities.push({ file: snapshot.file, line: ast.getLineAndCharacterOfPosition(n.getStart()).line + 1, api: api ?? expr });
        a.add(snapshot, 'POWER-ACTIVITY-REVIEW', `${api ?? expr} 需要核对后台活跃与退出条件`,
          '按实际前后台场景检查停止时机与频次；用系统事件/Trace复验，不能将调用数量换算耗电量。', n, 0.6);
      }
    });
  }
  for (const start of starts) if (!stops.has(start.family))
    a.add(start.snapshot, 'POWER-BACKGROUND-TASK-UNPAIRED', `${start.api} 未见对应的${start.family === 'suspend' ? ' cancelSuspendDelay' : ' stopBackgroundRunning'} 调用`,
      `在任务结束或 Ability 退出时停止${start.family === 'suspend' ? '延迟任务' : '长时任务'}；跨文件、跨 Ability 或由系统回收的路径需人工确认。来源：harmonyos-background-tasks/text/03-continuous-task.md。`,
      start.node, 0.7);
  a.result.details = { activities, events: [] };
  a.section('后台活动线索', ['源码', '行', '入口'], activities.map(c => [c.file, c.line, c.api]));
  if (a.input.report === undefined) { a.missing('未导入真机系统功耗/高负载事件；静态调用不能证明实测能耗'); return; }
  const parse = (value: unknown) => {
    const r = record(value);
    if (r.schema !== 'quallens.power/1') throw Error('GOVERNANCE_POWER_SCHEMA');
    const c = record(r.conditions);
    for (const key of ['device', 'os', 'scenario', 'bundle']) string(c[key]);
    for (const key of ['durationSeconds', 'temperatureC', 'batteryPercent']) count(c[key]);
    for (const key of ['foreground', 'emulator']) if (typeof c[key] !== 'boolean') throw Error('GOVERNANCE_POWER_CONDITIONS');
    if (Number(c.durationSeconds) <= 0 || Number(c.batteryPercent) > 100) throw Error('GOVERNANCE_POWER_CONDITIONS');
    const start = typeof c.startedAt === 'string' ? Date.parse(c.startedAt) : NaN;
    const events = list(r.events).map(raw => {
      const e = record(raw), at = string(e.at);
      if (!Number.isFinite(Date.parse(at))) throw Error('GOVERNANCE_EVENT_TIME');
      return { bundle: string(e.bundle), at, name: string(e.name), value: e.value === undefined ? null : count(e.value),
        unit: e.unit === undefined ? '' : string(e.unit) };
    }).filter(e => e.bundle === c.bundle && (!Number.isFinite(start) ||
      Date.parse(e.at) >= start && Date.parse(e.at) <= start + Number(c.durationSeconds) * 1000));
    if (!Number.isFinite(start)) a.missing('未提供采集窗口 startedAt，事件时间范围未核验');
    if (c.emulator) a.missing('模拟器事件不能替代真机功耗确认');
    return { conditions: c, events, trace: r.trace, energyMwh: r.energyMwh === undefined ? undefined : count(r.energyMwh),
      measurement: r.measurement === undefined ? undefined : string(r.measurement) };
  };
  const current = parse(a.input.report);
  a.result.details.events = current.events;
  a.result.details.conditions = current.conditions;
  if (current.energyMwh !== undefined && current.measurement) a.result.details.energyMwh = current.energyMwh;
  else a.missing('没有具名仪器或系统测量来源的能耗读数；CPU、事件次数不换算电量');
  if (a.input.baseline !== undefined) {
    const baseline = parse(a.input.baseline), keys = ['device', 'os', 'scenario', 'durationSeconds', 'foreground', 'temperatureC', 'batteryPercent', 'emulator', 'bundle'];
    const comparable = !current.conditions.emulator && !!current.conditions.startedAt && !!baseline.conditions.startedAt &&
      stableHash(keys.map(k => baseline.conditions[k])) === stableHash(keys.map(k => current.conditions[k]));
    a.result.details.comparison = { comparable, currentEvents: current.events.length, baselineEvents: baseline.events.length,
      ...(comparable && current.measurement && baseline.measurement === current.measurement && current.energyMwh !== undefined &&
        baseline.energyMwh !== undefined ? { energyDeltaMwh: current.energyMwh - baseline.energyMwh } : {}) };
    if (!comparable) a.missing('基线与当前采集条件缺失或不一致，仅作描述统计');
  }
  a.section('应用系统事件', ['时间', '事件', '读数', '单位'], current.events.map(e => [e.at, e.name, e.value, e.unit]));
  if (current.trace === undefined) a.missing('未提供应用Trace，无法核对事件窗口内的资源活动');
  else {
    const trace = record(current.trace);
    if (typeof trace.text !== 'string' || trace.contentHash !== contentHash(trace.text) ||
      trace.bundle !== current.conditions.bundle || !Number.isSafeInteger(trace.pid) || Number(trace.pid) < 1)
      throw Error('GOVERNANCE_TRACE_IDENTITY');
    const anchor = trace.anchor === undefined ? {} : record(trace.anchor);
    const wall = typeof anchor.wallTime === 'string' ? Date.parse(anchor.wallTime) : NaN;
    const start = typeof current.conditions.startedAt === 'string' ? Date.parse(current.conditions.startedAt) : NaN;
    if (!Number.isFinite(wall) || !Number.isFinite(start) || typeof anchor.bootSeconds !== 'number' ||
      !Number.isFinite(anchor.bootSeconds) || anchor.bootSeconds < 0) a.missing('Trace缺少有效时钟锚点或采集窗口，不关联系统事件');
    else {
      const parsed = analyzeTrace(trace.text, { pid: Number(trace.pid) });
      const offset = wall - anchor.bootSeconds * 1000, end = start + Number(current.conditions.durationSeconds) * 1000;
      const frames = parsed.frames.map(frame => ({ ...frame, atMs: offset + frame.startMs }))
        .filter(f => f.atMs >= start && f.atMs + f.durationMs <= end);
      const counters = parsed.counters.map(c => ({ ...c, atMs: offset + c.atMs })).filter(c => c.atMs >= start && c.atMs <= end);
      const correlations = current.events.map(event => ({ event: event.name, at: event.at,
        frameLines: frames.filter(f => Date.parse(event.at) >= f.atMs && Date.parse(event.at) <= f.atMs + f.durationMs).map(f => f.line) }));
      a.result.details.trace = { contentHash: trace.contentHash, pid: trace.pid, anchor, frames, counters, correlations };
      parsed.missing.forEach(m => a.missing(`Trace：${m}`));
      if (parsed.totalFrames > parsed.frames.length) a.missing('Trace展示帧达到上限，事件关联不完整');
      if (!frames.length && !counters.length) a.missing('采集窗口内没有完整的应用Trace帧或计数点');
      a.section('事件与Trace窗口', ['事件', '时间', '重叠帧起始行'],
        correlations.map(c => [c.event, c.at, c.frameLines.join(',') || '未见重叠']));
      a.result.notes.push('Trace时钟与PID/应用绑定由导入者提供；时间重叠不是因果证据，帧耗时不换算能耗。');
    }
  }
  a.result.notes.push('同条件比较不证明统计显著或因果；前后台、设备温度及电量由调用者提供，需保留原始采集证据。');
}
