import http from 'node:http';

// Loopback-only fixture for DemoSession's registered origin. No proxy, filesystem
// access, credentials or external resources; request bodies are not retained.
if (!process.argv.includes('--serve')) throw Error('Run with --serve; the fixture listens on 127.0.0.1:18765');
const page = `<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>QualLens Web 调试实验</title>
<style>body{font:18px system-ui;margin:24px;line-height:1.6;color:#20242a;background:#f4f6f8}
button{font:inherit;min-height:48px;padding:8px 20px;margin:8px 8px 8px 0}
pre{white-space:pre-wrap;overflow-wrap:anywhere}</style>
<h1>Web 调试实验</h1><p>页面、日志和请求均来自本机。</p>
<p id="storage">Storage：读取中</p>
<button id="log">输出日志</button><button id="request">请求本地数据</button>
<button id="missing">触发 404</button><button id="netfail">触发资源错误</button>
<pre id="result">等待操作</pre>
<script>
localStorage.setItem('demo.greeting','Hello QualLens');
localStorage.setItem('demo.token','fixture-token-should-redact');
sessionStorage.setItem('demo.session','active');
const stored=Object.keys(localStorage).map(k=>k+'='+localStorage.getItem(k)).join(' | ');
document.getElementById('storage').textContent='Storage：'+stored+' | sessionStorage.demo.session='+sessionStorage.getItem('demo.session');
const result=document.getElementById('result');
document.getElementById('log').onclick=()=>{console.info('QUALLENS_WEB_FIXTURE_LOG');result.textContent='已输出测试日志'};
document.getElementById('request').onclick=async()=>{try{const r=await fetch('/items');result.textContent=JSON.stringify(await r.json(),null,2)}catch(e){result.textContent=String(e)}};
document.getElementById('missing').onclick=()=>{const img=new Image();img.onerror=()=>{result.textContent='缺失资源已返回 404'};img.src='/missing.png?t='+Date.now()};
document.getElementById('netfail').onclick=()=>{const img=new Image();img.onerror=()=>{result.textContent='资源加载失败（连接被拒绝）'};img.src='http://127.0.0.1:18766/missing.png?t='+Date.now()};
console.info('QUALLENS_WEB_FIXTURE_READY');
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
server.listen(18765, '127.0.0.1', () => console.log('QualLens fixture ready: http://127.0.0.1:18765'));
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => { server.closeAllConnections(); server.close(); });
