import fs from 'node:fs/promises';
import path from 'node:path';
import { ConfigStore, ModelSettingsStore, withModelCredential, createAgentModel, modelSnapshot } from '@quallens/agent-runtime';
import type { ModelImage } from '@quallens/contracts';
import { EventCursor, RUNTIME_PROTOCOL_VERSION, type AgentPhase, type QualityRun, type RunStatus, type RuntimeMessage } from '@quallens/contracts';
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
async function readImages(value: unknown): Promise<ModelImage[]> {
  if (value === undefined) return [];
  const files = String(value).split(',').map(item => item.trim()).filter(Boolean);
  if (!files.length || files.length > 2) throw Error('CLI_ARGUMENT: --image 支持 1–2 个逗号分隔的图片');
  const media: Record<string, ModelImage['mediaType']> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' };
  const images: ModelImage[] = [];
  for (const file of files) {
    const absolute = path.resolve(file), stat = await fs.lstat(absolute);
    const type = media[path.extname(absolute).toLowerCase()];
    if (!type || stat.isSymbolicLink() || !stat.isFile() || stat.size > 3 * 1024 * 1024)
      throw Error('CLI_ARGUMENT: 图片必须是 ≤3MiB 的 PNG/JPEG/WebP 普通文件');
    images.push({ name: path.basename(absolute), mediaType: type, base64: (await fs.readFile(absolute)).toString('base64') });
  }
  return images;
}
export async function agentCommand(command: Command, host: CliHost, io: CliIO, terminal: TerminalControls,
  output: AgentOutput): Promise<QualityRun> {
  const prompt = required(command, 'prompt'), config = await new ConfigStore(host.root).read();
  const images = await readImages(command.options.image);
  const settings = await new ModelSettingsStore().read();
  const model = settings.models.find(item => item.id === (command.options.model ?? settings.defaultModelId));
  if (!model) throw Error('MODEL_REQUIRED: 请先在 IDE 配置模型，或使用 model settings');
  const reasoning = command.options.reasoning;
  const snapshot = modelSnapshot({ ...model.provider, ...(reasoning ? { reasoning } : {}) }, settings.revision), knowledge = host.agentKnowledge();
  const driver = createAgentModel(snapshot.config);
  io.signal.throwIfAborted();
  output.event('running', 'context', { preparing: true });
  const run = withModelCredential(snapshot.config, settings.revision, io.signal, () => host.app.runtime.run(output.identity, { projectRoot: host.root, prompt,
    ...(typeof command.options.conversation === 'string' ? { conversationId: command.options.conversation } : {}),
    product: config.selection.product || undefined, ...(images.length ? { images } : {}) }, {
    model: driver, modelSnapshot: snapshot, knowledge, signal: io.signal, awaitMemoryExtraction: true,
    onAccepted: identity => output.event('running', 'context',
      { agentEvent: { phase: 'turn-accepted', identity } }),
    onDelta: (kind, text, turn) => output.event('running', kind === 'reasoning' ? 'reasoning' : 'model',
      { stream: { kind, text, turn } }),
    tools: { analysis: host.analysis.execute, configure: async (registry, signal) => {
      await host.toolchain.configure(registry, signal);
    }, onApproval: host.approval ? request => {
      output.event('running', 'approval', { approval: request });
      host.approval!(request, decision => host.app.runtime.approve(output.identity, request.id, decision));
    } : undefined },
    onPhase: phase => output.event('running', phase, {}),
    onEvent: event => output.event('running', event.runtimePhase, { agentEvent: event, text: event.text })
  }));
  terminal.onSteer = text => { host.app.runtime.steer(output.identity, text); };
  if (command.options.events || terminal.interactive) terminal.start();
  try { return await run; } finally { terminal.onSteer = undefined; }
}
