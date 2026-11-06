import { ConfigStore, createAgentModel, modelSnapshot } from '@ohmate/agent-runtime';
import { EventCursor, RUNTIME_PROTOCOL_VERSION, type AgentPhase, type QualityRun, type RunStatus, type RuntimeMessage } from '@ohmate/contracts';
import type { CliHost } from './host.js';
import { required, type Command } from './arguments.js';
import { emit, type CliIO, type TerminalControls } from './io.js';

export class AgentOutput {
  readonly identity;
  private sequence = 0;
  private readonly cursor;
  private pending = Promise.resolve();
  constructor(private readonly host: CliHost, private readonly command: Command, private readonly io: CliIO) {
    this.identity = host.identity({ prompt: command.options.prompt }, command.options.thread as string | undefined);
    this.cursor = new EventCursor(this.identity.turnId, this.identity);
  }
  private write(message: RuntimeMessage) {
    if (this.command.options.events) this.pending = this.pending.then(() => emit(this.io.output, message));
    // Mark handled immediately while preserving rejection for drain().
    void this.pending.catch(() => {});
  }
  event(status: RunStatus, phase: AgentPhase, payload: Record<string, unknown>) {
    const message: RuntimeMessage = { schemaVersion: RUNTIME_PROTOCOL_VERSION, messageType: 'event', requestId: this.identity.turnId,
      identity: this.identity, sequence: ++this.sequence, status, phase, payload };
    if (!this.cursor.accept(message)) throw Error('CLI_EVENT_IDENTITY');
    this.write(message);
    if (!this.command.options.events && typeof payload.text === 'string')
      this.io.error.write(JSON.stringify(payload.text) + '\n');
  }
  async finish(run: QualityRun): Promise<void> {
    this.event(run.status, 'idle', {});
    this.write({ schemaVersion: RUNTIME_PROTOCOL_VERSION, messageType: 'result', requestId: this.identity.turnId, identity: this.identity,
      taskType: 'agent', result: run });
    await this.pending;
  }
  async fail(code: string, cancelled: boolean): Promise<void> {
    this.event(cancelled ? 'cancelled' : 'failed', 'idle', {});
    this.write({ schemaVersion: RUNTIME_PROTOCOL_VERSION, messageType: 'error', requestId: this.identity.turnId, identity: this.identity,
      error: { code, message: code } });
    await this.pending;
  }
}
export async function agentCommand(command: Command, host: CliHost, io: CliIO, terminal: TerminalControls,
  output: AgentOutput): Promise<QualityRun> {
  const prompt = required(command, 'prompt'), config = await new ConfigStore(host.root).read();
  const model = config.models.find(item => item.id === (command.options.model ?? config.activeModelId));
  if (!model) throw Error('MODEL_REQUIRED: 请先在IDE配置模型，或审阅后使用config update');
  const snapshot = modelSnapshot(model.provider, config.revision), knowledge = await host.loadKnowledge(), skills = await host.loadSkills();
  const driver = createAgentModel(snapshot.config);
  io.signal.throwIfAborted();
  output.event('running', 'context', {});
  const run = host.app.runtime.run(output.identity, { projectRoot: host.root, prompt,
    product: config.selection.product || undefined,
    selectedSkills: typeof command.options.skill === 'string' ? command.options.skill.split(',') : [] }, {
    model: driver, modelSnapshot: snapshot, knowledge, skills, signal: io.signal,
    onDelta: (kind, text, turn) => output.event('running', kind === 'reasoning' ? 'reasoning' : 'model',
      { stream: { kind, text, turn } }),
    tools: { analysis: host.analysis.execute, configure: async (registry, signal) => {
      await host.toolchain.configure(registry, signal); await host.mcp.configure(registry, signal);
    }, onApproval: host.approval ? request => {
      output.event('running', 'approval', { approval: request });
      host.approval!(request, decision => host.app.runtime.approve(output.identity, request.id, decision));
    } : undefined },
    onPhase: phase => output.event('running', phase, {}),
    onEvent: event => output.event('running', event.runtimePhase, { agentEvent: event, text: event.text })
  });
  terminal.onSteer = text => { host.app.runtime.steer(output.identity, text); };
  if (command.options.events || terminal.interactive) terminal.start();
  try { return await run; } finally { terminal.onSteer = undefined; }
}
