import http from 'node:http';

// Loopback-only fixture for DemoSession's registered origin. No proxy, filesystem
// access, credentials or external resources; request bodies are not retained.
if (!process.argv.includes('--serve')) throw Error('Run with --serve; the fixture listens on 127.0.0.1:18765');
const page = `<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>OHMate Web 调试实验</title>
<style>body{font:18px system-ui;margin:24px;line-height:1.6;color:#20242a;background:#f4f6f8}
button{font:inherit;min-height:48px;padding:8px 20px;margin:8px 8px 8px 0}
pre{white-space:pre-wrap;overflow-wrap:anywhere}</style>
<h1>Web 调试实验</h1><p>页面、日志和请求均来自本机。</p>
<button id="log">输出日志</button><button id="request">请求本地数据</button>
<pre id="result">等待操作</pre>
<script>
const result=document.getElementById('result');
document.getElementById('log').onclick=()=>{console.info('OHMATE_WEB_FIXTURE_LOG');result.textContent='已输出测试日志'};
document.getElementById('request').onclick=async()=>{try{const r=await fetch('/items');result.textContent=JSON.stringify(await r.json(),null,2)}catch(e){result.textContent=String(e)}};
console.info('OHMATE_WEB_FIXTURE_READY');
</script></html>`;
const server = http.createServer((request, response) => {
  request.resume();
  response.setHeader('Cache-Control', 'no-store');
  if (request.method !== 'GET') { response.writeHead(405); response.end('GET only'); return; }
  if (request.url === '/items') {
    response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
    response.end(JSON.stringify([{ id: 1, name: '本机服务示例' }, { id: 2, name: '可重放请求' }]));
  } else if (request.url === '/web') {
    response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); response.end(page);
  } else { response.writeHead(404); response.end('Unknown fixture route'); }
});
server.requestTimeout = 5000;
server.headersTimeout = 5000;
server.listen(18765, '127.0.0.1', () => console.log('OHMate fixture ready: http://127.0.0.1:18765'));
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => { server.closeAllConnections(); server.close(); });
