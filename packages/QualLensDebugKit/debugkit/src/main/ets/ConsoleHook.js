// JavaScript boundary for the platform's variadic console API. ArkTS callers receive a typed disposer.
let owner;
export function attachConsole(sink) {
  if (owner) throw new Error('CONSOLE_ALREADY_ATTACHED');
  const token = {};
  owner = token;
  let emitting = false;
  const hooks = [];
  const restore = () => {
    const failures = [];
    for (const hook of hooks.slice().reverse()) {
      try { if (console[hook.name] === hook.wrapper) console[hook.name] = hook.original; }
      catch (error) { failures.push(error); }
    }
    if (failures.length) throw new Error('CONSOLE_RESTORE_FAILED');
  };
  try { for (const name of ['log', 'info', 'warn', 'error', 'debug']) {
    const original = console[name];
    const wrapper = function (...args) {
      if (!emitting && owner === token) {
        emitting = true;
        try {
          const text = args.slice(0, 16).map(value => {
            try { return typeof value === 'string' ? value.slice(0, 8192) : String(value).slice(0, 8192); }
            catch (_) { return '[unprintable]'; }
          }).join(' ').slice(0, 8192);
          sink(name === 'log' ? 'info' : name, text);
        } catch (_) {
          // Telemetry must never prevent the original console from receiving the original arguments.
        } finally { emitting = false; }
      }
      return original.apply(console, args);
    };
    hooks.push({ name, original, wrapper });
    console[name] = wrapper;
    if (console[name] !== wrapper) throw new Error('CONSOLE_ATTACH_FAILED');
  } } catch (error) {
    try { restore(); } finally { owner = undefined; }
    throw error;
  }
  return () => {
    if (owner !== token) return;
    try { restore(); } finally { owner = undefined; }
  };
}

// 进程级 Console 仅允许单所有者；辅助采集失败不能阻止第二个 Runtime 启动。
export function attachOptionalConsole(sink, onUnavailable) {
  try { return attachConsole(sink); }
  catch (error) {
    onUnavailable(error instanceof Error ? error : new Error('CONSOLE_ATTACH_FAILED'));
    return undefined;
  }
}
