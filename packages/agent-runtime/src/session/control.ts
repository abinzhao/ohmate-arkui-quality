import { contentHash, stableHash, canTransition, validateRuntimeMessage, RUNTIME_PROTOCOL_VERSION,
  type InputIdentity, type RunStatus } from '@quallens/contracts';
import { boundedString } from '../context/bounds.js';

export interface Supplement { sequence: number; text: string; contentHash: string }
/** 补充只进入队列；执行循环在工具边界消费，已发出的动作保持原参数。 */
export class AgentControl {
  readonly identity: InputIdentity;
  private readonly controller = new AbortController();
  private queue: Supplement[] = [];
  private readonly consumed: Supplement[] = [];
  private bytes = 0;
  private sequence = 0;
  private current: RunStatus = 'queued';
  constructor(identity: InputIdentity) {
    validateRuntimeMessage(JSON.stringify({ schemaVersion: RUNTIME_PROTOCOL_VERSION, messageType: 'steer', requestId: 'control',
      identity, payload: { text: 'validate' } }));
    this.identity = Object.freeze(structuredClone(identity));
  }
  get signal(): AbortSignal { return this.controller.signal; }
  get status(): RunStatus { return this.current; }
  get hasPending(): boolean { return this.queue.length > 0; }
  get revision(): number { return this.consumed.length; }
  get supplements(): Supplement[] { return structuredClone(this.consumed); }
  get pendingInputs(): Supplement[] { return structuredClone(this.queue); }
  begin(): void {
    if (this.current === 'cancelled') return;
    if (this.current !== 'queued') throw Error('TURN_ALREADY_STARTED');
    this.current = 'running';
  }
  finish(status: RunStatus): void {
    if (canTransition(this.current, status)) this.current = status;
  }
  steer(identity: InputIdentity, text: string): Supplement {
    if (stableHash(identity) !== stableHash(this.identity)) throw Error('INPUT_IDENTITY');
    if (!['queued', 'running'].includes(this.current)) throw Error('TURN_TERMINAL');
    boundedString(text, 'text', 16000);
    if (this.queue.length >= 8 || this.sequence >= 64 || this.bytes + Buffer.byteLength(text) > 32000) throw Error('INPUT_QUEUE_LIMIT');
    const item = { sequence: ++this.sequence, text, contentHash: contentHash(text) };
    this.queue.push(item); this.bytes += Buffer.byteLength(text);
    return { ...item };
  }
  take(): Supplement[] {
    const items = this.queue;
    this.queue = []; this.consumed.push(...items);
    return structuredClone(items);
  }
  cancel(): void {
    if (!['queued', 'running'].includes(this.current)) return;
    this.current = 'cancelled'; this.controller.abort(Error('CANCELLED')); this.queue = [];
  }
}
