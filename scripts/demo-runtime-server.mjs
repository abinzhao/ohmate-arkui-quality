import http from 'node:http';

// Explicit loopback fixture for the consuming Demo; never forwards data to another service.
const page = `<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>本机 Web 演示</title>
<style>body{font:16px system-ui;margin:24px;line-height:1.7}button{padding:14px 20px;font:inherit}</style>
<h1>本机 Web 演示</h1><p>在调试中心的 Web 模块开启 vConsole，可查看此页面的日志和请求。</p>
<button id="request">请求本地数据</button><pre id="result">等待操作</pre>
<script>document.querySelector('#request').onclick=async()=>{
console.info('demo web request');
try{const value=await fetch('/items').then(r=>r.json());document.querySelector('#result').textContent=JSON.stringify(value,null,2);}
catch(error){console.error(String(error));document.querySelector('#result').textContent=String(error);}
};console.info('demo page ready');</script></html>`;
const server = http.createServer((request, response) => {
  if (request.method !== 'GET') { response.writeHead(405).end(); return; }
  response.setHeader('Cache-Control', 'no-store');
  if (request.url === '/web') {
    response.setHeader('Content-Type', 'text/html; charset=utf-8'); response.end(page);
  } else if (request.url === '/items') {
    response.setHeader('Content-Type', 'application/json; charset=utf-8');
    response.end(JSON.stringify([{ id: 1, name: '本机真实 HTTP 响应' }, { id: 2, name: '离线演示数据' }]));
  } else { response.writeHead(404).end('Not found'); }
});
server.listen(18765, '127.0.0.1', () => console.log('Demo fixture: http://127.0.0.1:18765/web'));
server.on('error', error => { console.error(error.message); process.exitCode = 1; });
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => server.close());
