/**
 * Tool pipeline stages shared by every registered tool. The existing registry
 * already performs these steps inline; this module gives the guard a named,
 * monotonic contract so a later stage cannot turn a denial back into an allow.
 *
 * Stage order: preExecute (schema/path) → guard (read/write policy) → approval
 * → execute → postExecute (normalize/redact/bound) → finalize (evidence/card).
 */
export type ToolPipelineStage = 'preExecute' | 'guard' | 'approval' | 'execute' | 'postExecute' | 'finalize';

export const TOOL_PIPELINE_STAGES: readonly ToolPipelineStage[] =
  ['preExecute', 'guard', 'approval', 'execute', 'postExecute', 'finalize'];

export class ToolGuard {
  private reason?: string;
  constructor(private readonly context: { callId?: string; toolId?: string } = {}) {}
  /** The first denial wins; later deny calls are ignored. */
  deny(reason: string): void { this.reason ??= reason; }
  get denied(): boolean { return this.reason !== undefined; }
  get denial(): string | undefined { return this.reason; }
  assert(): void { if (this.reason) throw Error(this.reason); }
  describe(): { callId?: string; toolId?: string; allowed: boolean; reason?: string } {
    return { ...this.context, allowed: !this.reason, ...(this.reason ? { reason: this.reason } : {}) };
  }
}
