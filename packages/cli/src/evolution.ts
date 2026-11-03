import { EvolutionService, redactValue, type EvolutionRequest } from '@ohmate/agent-runtime';
import type { CliHost } from './host.js';
import { required, type Command } from './arguments.js';
import { outcome, readInput, type CliIO } from './io.js';

export async function evolutionCommand(command: Command, host: CliHost, io: CliIO) {
  const service = new EvolutionService(host.root, host.loadKnowledge), action = command.name.split(' ')[1];
  if (action === 'list') return outcome(await service.catalog());
  const request: EvolutionRequest = action === 'extract' ? { action, threadId: required(command, 'thread'),
    turnId: required(command, 'turn'), kind: required(command, 'target') as 'memory' | 'skill',
    name: required(command, 'name'), trigger: required(command, 'trigger'),
    ...(command.options.input ? { text: await readInput(required(command, 'input'), io, 8000) } : {}) } :
    { action: action as EvolutionRequest['action'], ...(command.args[0] ? { id: command.args[0] } : {}) };
  const plan = await service.preview(request);
  if (!command.options.apply || !host.approval) return outcome({ plan }, 'requiresApproval', 'REQUIRES_APPROVAL');
  io.error.write(JSON.stringify(redactValue({ plan }), null, 2) + '\n');
  const result = await host.runTool('evolution.apply', registry => service.register(registry, plan), io.signal);
  return outcome(result, result.status, result.error?.code ?? (result.status === 'completed' ? 'OK' : 'REQUIRES_APPROVAL'), result.missing);
}
