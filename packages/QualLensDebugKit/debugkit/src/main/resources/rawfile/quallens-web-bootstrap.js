// Called in the top frame only after the host has checked the exact authorized page.
// withConsole 为 false 时只安装控制台日志桥接，不加载或实例化 vConsole。
(function (token, page, traceId, withConsole) {
  if (window !== window.top || location.href.split(/[?#]/)[0] !== page) return 'scope-denied';
  if (window.__quallensWeb) window.__quallensWeb.destroy();
  let active = true, port, count = 0, second = 0, sending = false, lastError = '';
  const hooks = [];
  let panel = null;
  if (withConsole === true) {
    panel = new window.__quallensVConsole({ defaultPlugins: ['system', 'network', 'element'],
      maxLogNumber: 200, theme: 'light' });
    delete window.__quallensVConsole;
  }
  function destroy() {
    if (!active) return;
    active = false;
    window.removeEventListener('message', receive);
    window.removeEventListener('pagehide', destroy);
    window.removeEventListener('popstate', scopeChanged);
    for (const hook of hooks) if (console[hook.name] === hook.wrapper) console[hook.name] = hook.original;
    try { if (panel) panel.destroy(); } finally {
      if (port) port.close();
      if (window.__quallensWeb && window.__quallensWeb.token === token) delete window.__quallensWeb;
    }
  }
  function scopeChanged() {
    if (location.href.split(/[?#]/)[0] !== page) destroy();
  }
  function receive(event) {
    if (event.data !== token || !event.ports || !event.ports[0] || !active) return;
    // The native endpoint sends this unique token to the exact authorized origin.
    if (event.origin && event.origin !== 'null' && event.origin !== location.origin) return;
    port = event.ports[0];
    window.removeEventListener('message', receive);
  }
  for (const name of ['log', 'info', 'warn', 'error', 'debug']) {
    const original = console[name];
    const wrapper = function (...args) {
      scopeChanged();
      if (active && port && !sending) {
        const current = Math.floor(Date.now() / 1000);
        if (current !== second) { second = current; count = 0; }
        if (++count <= 40) {
          sending = true;
          try {
            const text = args.slice(0, 16).map(value => {
              try { return String(value).slice(0, 1024); } catch (_) { return '[unprintable]'; }
            }).join(' ').slice(0, 8192);
            port.postMessage(JSON.stringify({ token, traceId, page, level: name === 'log' ? 'info' : name, text }));
          } catch (_) { /* A closed port must not change the page's console behavior. */ }
          finally { sending = false; }
        }
      }
      return original.apply(console, args);
    };
    hooks.push({ name, original, wrapper });
    try { console[name] = wrapper; } catch (error) { destroy(); throw error; }
    if (console[name] !== wrapper) { destroy(); throw new Error('QUALLENS_WEB_CONSOLE_READ_ONLY'); }
  }
  window.addEventListener('message', receive);
  window.addEventListener('pagehide', destroy);
  window.addEventListener('popstate', scopeChanged);
  window.__quallensWeb = {
    token, destroy,
    lastError: function () { return lastError; },
    show: function () {
      if (!panel) { lastError = '页面内控制台未开启'; return false; }
      try { panel.show(); lastError = ''; return true; }
      catch (error) { lastError = String((error && error.message) || error).slice(0, 200); return false; }
    },
    hide: function () {
      if (!panel) { lastError = '页面内控制台未开启'; return false; }
      try { panel.hide(); lastError = ''; return true; }
      catch (error) { lastError = String((error && error.message) || error).slice(0, 200); return false; }
    }
  };
  return 'mounted';
})
