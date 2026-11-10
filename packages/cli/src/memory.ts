import { ConfigStore, ProjectMemory, projectLearnings, redactValue } from '@quallens/agent-runtime';
import type { CliHost } from './host.js';
import { integer, type Command } from './arguments.js';
import { outcome, type CliIO } from './io.js';

export async function memoryCommand(command: Command, host: CliHost, io: CliIO) {
  const memory = new ProjectMemory(host.root);
  if (command.name === 'memory learnings') return outcome({ learnings: await projectLearnings(host.root) });
  if (command.name === 'memory show') {
    const config = await new ConfigStore(host.root).read(), { userContext: _text, ...snapshot } = await memory.resolve([], config);
    return outcome({ ...snapshot, memory: config.memory, globalRules: config.globalRules, rules: config.rules,
      rulesLength: config.rulesLength });
  }
  const kind = command.args[0];
  if (kind !== 'memory' && kind !== 'rules') throw Error('CLI_ARGUMENT: 请选择memory或rules');
  const revision = integer(command, 'revision', 0, Number.MAX_SAFE_INTEGER);
  const files = typeof command.options.sources === 'string'
    ? command.options.sources.split(',').map(value => value.trim()).filter(Boolean) : undefined;
  const plan = await memory.previewReview(kind, revision, files);
  if (!command.options.apply || !host.approval) return outcome({ plan }, 'requiresApproval', 'REQUIRES_APPROVAL');
  io.error.write(JSON.stringify(redactValue({ plan }), null, 2) + '\n');
  const result = await host.runTool('memory.review', async registry => { await memory.registerReview(registry, plan); }, io.signal);
  return outcome(result, result.status, result.error?.code ?? (result.status === 'completed' ? 'OK' : 'REQUIRES_APPROVAL'), result.missing);
}
