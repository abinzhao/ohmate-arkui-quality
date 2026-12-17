import { createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import path from 'node:path';
import { stableHash, type ActionIdentity, type ApprovalTicket } from '@quallens/contracts';
import { cancellable } from '../context/bounds.js';

export type ApprovalTier = 'standard' | 'elevated';
export interface ApprovalRequest {
  id: string; actionHash: string; action: ActionIdentity; expiresAt: number; tier?: ApprovalTier;
  presentation?: { description: string; parameters: unknown; tier?: ApprovalTier; warning?: string };
}
interface Pending { request: ApprovalRequest; resolve?: (ticket: ApprovalTicket | null) => void }
export class ApprovalPolicy {
  private readonly secret = randomBytes(32);
  private readonly pending = new Map<string, Pending>();
  private readonly granted = new Map<string, ApprovalTicket>();
  private readonly now: () => number;
  private readonly ttlMs: number;
  constructor(options: { now?: () => number; ttlMs?: number } = {}) {
    this.now = options.now ?? Date.now;
    this.ttlMs = Math.max(1, Math.min(options.ttlMs ?? 60000, 300000));
  }
  private hash(action: ActionIdentity): string {
    if (!action.toolId || !action.toolVersion || !path.isAbsolute(action.projectRoot) ||
      action.targets.some(target => !path.isAbsolute(target)) ||
      !/^[a-f0-9]{64}$/.test(action.argumentsHash) || !/^[a-f0-9]{64}$/.test(action.executableHash) ||
      !Number.isSafeInteger(action.configRevision) || action.configRevision < 0) throw Error('APPROVAL_SCOPE');
    return stableHash(action);
  }
  private signature(ticket: Omit<ApprovalTicket, 'signature'>): string {
    return createHmac('sha256', this.secret).update(stableHash(ticket)).digest('hex');
  }
  verify(ticket: ApprovalTicket | null, action: ActionIdentity): boolean {
    if (!ticket || ticket.expiresAt <= this.now() || ticket.actionHash !== this.hash(action) ||
      !/^[a-f0-9]{64}$/.test(ticket.signature)) return false;
    const { id, actionHash, expiresAt } = ticket;
    return timingSafeEqual(Buffer.from(ticket.signature, 'hex'), Buffer.from(this.signature({ id, actionHash, expiresAt }), 'hex'));
  }
  grant(action: ActionIdentity): ApprovalTicket | null {
    const hash = this.hash(action), ticket = this.granted.get(hash) ?? null;
    if (!this.verify(ticket, action)) { this.granted.delete(hash); return null; }
    return structuredClone(ticket);
  }
  /** 仅限宿主显式声明的白名单工具；不经过用户弹窗，仍签发可校验、可过期的票据。 */
  issue(action: ActionIdentity): ApprovalTicket {
    const actionHash = this.hash(action), expiresAt = this.now() + this.ttlMs;
    const ticket = { id: randomUUID(), actionHash, expiresAt, signature: this.signature({ id: '', actionHash, expiresAt }) };
    const signed = { ...ticket, signature: this.signature({ id: ticket.id, actionHash, expiresAt }) };
    if (this.granted.size >= 64) this.granted.delete(this.granted.keys().next().value!);
    this.granted.set(actionHash, signed);
    return structuredClone(signed);
  }
  request(action: ActionIdentity, presentation?: ApprovalRequest['presentation'],
    tier: ApprovalTier = 'standard'): ApprovalRequest {
    const actionHash = this.hash(action);
    this.expire();
    if (this.pending.size >= 16) throw Error('APPROVAL_LIMIT');
    const request = { id: randomUUID(), actionHash, action: structuredClone(action), expiresAt: this.now() + this.ttlMs,
      tier, ...(presentation ? { presentation: structuredClone({ ...presentation, tier }) } : {}) };
    this.pending.set(request.id, { request });
    return structuredClone(request);
  }
  /** Only the host's user-action handler receives this API, never the model tool registry. */
  respond(id: string, decision: 'approve' | 'reject'): ApprovalTicket | null {
    const item = this.pending.get(id);
    if (!item) throw Error('APPROVAL_UNKNOWN');
    this.pending.delete(id);
    if (item.request.expiresAt <= this.now()) { item.resolve?.(null); throw Error('APPROVAL_EXPIRED'); }
    if (decision !== 'approve' && decision !== 'reject') { item.resolve?.(null); throw Error('APPROVAL_DECISION'); }
    let ticket: ApprovalTicket | null = null;
    if (decision === 'approve') {
      const { id, actionHash, expiresAt } = item.request;
      ticket = { id, actionHash, expiresAt, signature: this.signature({ id, actionHash, expiresAt }) };
      if (this.granted.size >= 64) this.granted.delete(this.granted.keys().next().value!);
      this.granted.set(actionHash, ticket);
    }
    item.resolve?.(ticket);
    return ticket ? structuredClone(ticket) : null;
  }
  async wait(request: ApprovalRequest, signal: AbortSignal, notify: (request: ApprovalRequest) => void): Promise<ApprovalTicket | null> {
    const item = this.pending.get(request.id);
    if (!item) throw Error('APPROVAL_UNKNOWN');
    const answer = new Promise<ApprovalTicket | null>(resolve => { item.resolve = resolve; });
    const timer = setTimeout(() => { this.pending.delete(request.id); item.resolve?.(null); },
      Math.max(1, item.request.expiresAt - this.now()));
    try {
      signal.throwIfAborted();
      notify(structuredClone(item.request));
      return await cancellable(answer, signal);
    } finally { clearTimeout(timer); this.pending.delete(request.id); }
  }
  close(): void {
    for (const item of this.pending.values()) item.resolve?.(null);
    this.pending.clear(); this.granted.clear();
  }
  private expire(): void {
    for (const [id, item] of this.pending) if (item.request.expiresAt <= this.now()) {
      item.resolve?.(null); this.pending.delete(id);
    }
    for (const [hash, ticket] of this.granted) if (ticket.expiresAt <= this.now()) this.granted.delete(hash);
  }
}
