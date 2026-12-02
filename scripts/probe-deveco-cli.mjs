import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';

// Offline capability ledger for the installed DevEco CLI. Every entry is the
// result of an actual `--help` probe or MCP handshake; nothing is inferred from
// a version number, so alpha/daily commands cannot be mistaken for stable ones.
const root = path.resolve(import.meta.dirname, '..');
const args = process.argv.slice(2);
const option = name => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
};
const asJson = args.includes('--json');
const output = path.resolve(root, option('--output') ?? 'build/deveco-cli-probe.json');
const project = path.resolve(root, option('--project') ?? 'packages/QualLensDebugKit');
const explicitCli = option('--cli') ?? process.env.QUALLENS_DEVECO_CLI;
const platform = process.platform;
const executableNames = platform === 'win32' ? ['devecocli.cmd', 'devecocli.exe', 'devecocli'] : ['devecocli'];

function resolveCli() {
  if (explicitCli) return explicitCli;
  const directories = (process.env.PATH ?? '').split(path.delimiter).filter(Boolean);
  for (const directory of directories) {
    for (const name of executableNames) {
      const candidate = path.join(directory, name);
      try {
        if (fs.statSync(candidate).isFile()) return candidate;
      } catch { /* not present in this directory */ }
    }
  }
  return executableNames[0];
}

const cli = resolveCli();
const hash = text => createHash('sha256').update(text).digest('hex');

function run(commandArgs, timeoutMs = 20000) {
  return new Promise(resolve => {
    const child = spawn(cli, commandArgs, {
      cwd: project,
      env: { ...process.env, DEVECO_CLI_DISABLE_TELEMETRY: '1', DEVECO_CLI_DISABLE_UPDATE: 'all' },
      shell: false,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe']
    });
    const parts = { stdout: [], stderr: [] };
    let bytes = 0, truncated = false, settled = false;
    const finish = (status, exitCode) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({
        status,
        exitCode,
        stdout: Buffer.concat(parts.stdout).toString('utf8'),
        stderr: Buffer.concat(parts.stderr).toString('utf8'),
        truncated
      });
    };
    const timer = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch { /* already gone */ }
      finish('timedOut', null);
    }, timeoutMs);
    for (const stream of ['stdout', 'stderr']) {
      child[stream].on('data', chunk => {
        const kept = chunk.subarray(0, Math.max(0, 256 * 1024 - bytes));
        if (kept.length) parts[stream].push(kept);
        bytes += kept.length;
        if (kept.length < chunk.length) truncated = true;
      });
    }
    child.once('error', error => finish('failed', null));
    child.once('close', code => finish(code === 0 ? 'completed' : 'failed', code));
  });
}

const usageLine = text => /^Usage: devecocli (.+)$/m.exec(text)?.[1]?.trim() ?? null;
const flagsOf = text => [...new Set([...text.matchAll(/--[\w-]+/g)].map(match => match[0]))].sort();
const helpHash = text => hash(text.replace(/\s+/g, ' ').trim());

function subcommandsOf(text) {
  const lines = text.split('\n');
  const start = lines.findIndex(line => /^\s*Commands:\s*$/.test(line));
  if (start < 0) return [];
  const names = [];
  for (const line of lines.slice(start + 1)) {
    if (!line.trim()) continue;
    if (!/^\s{2,}\S/.test(line)) break;
    const name = /^\s{2}([a-zA-Z][\w:-]*)/.exec(line)?.[1];
    if (name && !['help'].includes(name)) names.push(name.replace(/\|.*$/, ''));
  }
  return [...new Set(names)].sort();
}

async function probeCommand(command) {
  const result = await run([command, '--help']);
  const usage = usageLine(result.stdout);
  const expected = new RegExp(`^${command.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:\\s|\\[|$)`);
  const available = result.status === 'completed' && !!usage && expected.test(usage);
  return {
    available,
    exitCode: result.exitCode,
    status: result.status,
    usage,
    flags: flagsOf(result.stdout),
    subcommands: subcommandsOf(result.stdout),
    helpHash: helpHash(result.stdout),
    truncated: result.truncated,
    ...(!available ? { reason: usage ? 'USAGE_MISMATCH' : 'USAGE_MISSING' } : {})
  };
}

function probeMcp(timeoutMs = 30000) {
  return new Promise(resolve => {
    const child = spawn(cli, ['serve', 'mcp'], {
      cwd: project,
      env: { ...process.env, DEVECO_CLI_DISABLE_TELEMETRY: '1', DEVECO_CLI_DISABLE_UPDATE: 'all' },
      shell: false,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe']
    });
    let buffer = '', settled = false, stderr = '', serverInfo = null, protocolVersion = null;
    const finish = value => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { child.stdin.end(); } catch { /* closed */ }
      try { child.kill('SIGKILL'); } catch { /* closed */ }
      resolve(value);
    };
    const timer = setTimeout(() => finish({ available: false, error: 'MCP_TIMEOUT' }), timeoutMs);
    const send = message => child.stdin.write(`${JSON.stringify(message)}\n`);
    child.stdout.on('data', chunk => {
      buffer += chunk.toString('utf8');
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        if (!line.trim()) continue;
        let message;
        try { message = JSON.parse(line); } catch { continue; }
        if (message.method === 'roots/list' && message.id !== undefined) {
          send({ jsonrpc: '2.0', id: message.id, result: { roots: [] } });
          continue;
        }
        if (message.id === 1) {
          if (!message.result) return finish({ available: false, error: 'MCP_INITIALIZE_FAILED' });
          serverInfo = message.result.serverInfo ?? null;
          protocolVersion = message.result.protocolVersion ?? null;
          send({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
        }
        if (message.id === 2) {
          if (message.error) return finish({ available: false, error: `MCP_TOOLS:${message.error.message ?? 'error'}` });
          const tools = (message.result?.tools ?? []).map(tool => ({
            name: String(tool.name ?? ''),
            descriptionHash: hash(String(tool.description ?? ''))
          })).sort((left, right) => left.name.localeCompare(right.name));
          finish({ available: tools.length > 0, serverInfo, protocolVersion, tools,
            ...(!tools.length ? { error: 'MCP_TOOLS_EMPTY' } : {}), ...(stderr ? { stderrHash: hash(stderr) } : {}) });
        }
      }
    });
    child.stderr.on('data', chunk => { if (stderr.length < 4096) stderr += chunk.toString('utf8'); });
    child.once('error', error => finish({ available: false, error: `MCP_SPAWN:${error.message}` }));
    child.once('close', code => { if (!settled) finish({ available: false, error: `MCP_CLOSED:${code}` }); });
    send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {
      protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'quallens-probe', version: '0.3.0' } } });
  });
}

const versionResult = await run(['--version'], 10000);
const version = versionResult.stdout.trim();
const rootHelp = await run(['--help'], 10000);
const commandNames = subcommandsOf(rootHelp.stdout);
const extra = ['profiler', 'workflow', 'debug'];
const commands = {};
for (const name of [...new Set([...commandNames, ...extra])]) commands[name] = await probeCommand(name);
for (const name of ['serve mcp', 'serve lsp']) {
  const [group, sub] = name.split(' ');
  const result = await run([group, sub, '--help'], 15000);
  const usage = usageLine(result.stdout);
  commands[name] = {
    available: result.status === 'completed' && !!usage && new RegExp(`^${group} ${sub}(?:\\s|\\[|$)`).test(usage),
    exitCode: result.exitCode,
    status: result.status,
    usage,
    flags: flagsOf(result.stdout),
    subcommands: subcommandsOf(result.stdout),
    helpHash: helpHash(result.stdout),
    truncated: result.truncated,
    ...(!usage ? { reason: 'USAGE_MISSING' } : {})
  };
}
const mcp = await probeMcp();

const report = {
  schemaVersion: 'quallens.deveco-cli-probe/1',
  probedAt: new Date().toISOString(),
  project: path.relative(root, project).split(path.sep).join('/'),
  cli: {
    resolved: cli,
    version,
    versionValid: /^v?\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(version),
    versionStatus: versionResult.status,
    versionExitCode: versionResult.exitCode
  },
  root: {
    exitCode: rootHelp.exitCode,
    commands: commandNames,
    helpHash: helpHash(rootHelp.stdout)
  },
  commands,
  observeOnly: extra.filter(name => !commandNames.includes(name)),
  mcp
};

fs.mkdirSync(path.dirname(output), { recursive: true });
fs.writeFileSync(output, `${JSON.stringify(report, null, 2)}\n`);

if (asJson) console.log(JSON.stringify(report, null, 2));
else {
  const state = name => commands[name]?.available ? 'available' : 'unavailable';
  console.log(`deveco-cli-probe: ${report.cli.version || 'unknown'}`);
  console.log(`output: ${path.relative(root, output)}`);
  console.log(`commands: ${commandNames.length} probed, ${extra.map(name => `${name}=${state(name)}`).join(', ')}`);
  console.log(`mcp: ${mcp.available ? `${mcp.tools.length} tools` : `unavailable (${mcp.error ?? 'unknown'})`}`);
}
process.exitCode = versionResult.status === 'completed' && rootHelp.status === 'completed' ? 0 : 1;
