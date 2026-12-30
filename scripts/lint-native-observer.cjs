'use strict';

const childProcess = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const binary = process.env.QUALLENS_LINT_BINARY;
const output = process.env.QUALLENS_LINT_EXIT_TRACE;
const agent = process.env.QUALLENS_LINT_AGENT;
function nativeErrors(file, prefix) {
  const errors = [];
  for (const line of prefix.split(/\r?\n/)) {
    if (!line.startsWith('[' + file + ', ')) continue;
    const error = /\] : (TXL\d{4}E)\b(.*)$/.exec(line);
    if (!error) continue;
    const limit = /Parse time limit \((\d{1,15}) cycles\) exceeded/.exec(error[2]);
    const position = /^ line (\d{1,9}) of /.exec(error[2]);
    errors.push({ code: error[1], ...(limit ? { limitCycles: Number(limit[1]) } : {}),
      ...(position ? { line: Number(position[1]) } : {}) });
    if (errors.length === 8) break;
  }
  return errors;
}
if (binary && output) {
  const original = childProcess.spawn;
  // 官方父进程会将单源文件子进程非零退出合并为空结果；只旁观已核对的二进制和退出状态。
  childProcess.spawn = function spawn(command, args, ...options) {
    // Code Linter 为各引擎构造独立环境，不传入父进程的 NODE_OPTIONS。
    // 只给已确认的本地 HPAuditor 入口添加观察器，不改变其规则、输入或运行环境的其它字段。
    if (agent && Array.isArray(args) && args.includes(agent) && path.basename(command).replace(/\.exe$/, '') === 'node') {
      const index = args.indexOf(agent);
      const env = { ...options[0]?.env, QUALLENS_LINT_BINARY: binary, QUALLENS_LINT_EXIT_TRACE: output };
      return original.call(this, command, [...args.slice(0, index), '--require', __filename, ...args.slice(index)],
        { ...options[0], env });
    }
    const child = original.call(this, command, args, ...options);
    if (command === binary && Array.isArray(args) && typeof args[2] === 'string' && path.isAbsolute(args[2])) {
      const file = args[2];
      // TXL may echo source after an error. Retain only diagnostic codes and numbers, not that text.
      let prefix = '';
      child.stderr?.on('data', chunk => {
        if (prefix.length < 4096) prefix += chunk.toString().slice(0, 4096 - prefix.length);
      });
      child.prependOnceListener('close', (code, signal) => {
        fs.appendFileSync(output, JSON.stringify({ pid: process.pid, file, code, signal,
          ...(code === 0 && signal === null ? {} : { errors: nativeErrors(file, prefix) }) }) + '\n', { mode: 0o600 });
      });
    }
    return child;
  };
}
