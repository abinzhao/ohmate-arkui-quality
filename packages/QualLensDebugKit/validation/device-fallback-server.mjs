import { createServer } from 'node:http';

// 只监听本机，使用 hdc rport 转发；不连真实服务、不返回模拟业务响应。
const port = 18767;
const rounds = new Map();
const log = (round, event) => process.stdout.write(JSON.stringify({ round, event }) + '\n');
const send = (response, status, body) => {
  response.writeHead(status, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store', Connection: 'close' });
  response.end(body);
};

const server = createServer((request, response) => {
  const match = /^\/(probe|disabled|enabled)\/([0-9]{13})\/(request|seen|drop)$/.exec(request.url ?? '');
  if (request.method !== 'GET' || !match) return send(response, 404, 'unknown test path');
  const round = match[1] + '/' + match[2];
  const action = match[3];
  if (!rounds.has(round)) {
    if (rounds.size >= 32) return send(response, 429, 'too many rounds');
    const state = { held: null, waiter: null, done: false };
    rounds.set(round, state);
    const expiry = setTimeout(() => {
      state.held?.socket?.destroy();
      if (state.waiter) send(state.waiter, 408, 'target request not received');
      rounds.delete(round);
    }, 6000);
    expiry.unref();
  }
  const state = rounds.get(round);
  if (state.done) return send(response, 409, 'round already finished');
  if (action === 'request' && !state.held) {
    state.held = response;
    log(round, 'request-arrived');
    if (state.waiter) {
      send(state.waiter, 200, 'seen');
      state.waiter = null;
      log(round, 'arrival-confirmed');
    }
    return;
  }
  if (action === 'seen' && !state.waiter) {
    if (!state.held) {
      state.waiter = response;
    } else {
      send(response, 200, 'seen');
      log(round, 'arrival-confirmed');
    }
    return;
  }
  if (action === 'drop' && state.held?.socket && !state.held.socket.destroyed) {
    // 同一条收到真实 GET 的连接未写任何字节，直接断开。
    state.done = true;
    state.held.socket.destroy();
    state.held = null;
    log(round, 'socket-dropped');
    return send(response, 200, 'dropped');
  }
  send(response, 409, 'invalid test order');
});

server.listen(port, '127.0.0.1', () => log('server', 'listening'));
