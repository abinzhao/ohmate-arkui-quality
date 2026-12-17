import type { AgentStage } from '@quallens/contracts';

export type StageStatus = 'pending' | 'active' | 'done' | 'failed' | 'skipped';
export interface StageProgress { completed: number; total: number }
export interface StageRecord {
  stage: AgentStage;
  status: StageStatus;
  startedAt?: string;
  finishedAt?: string;
  detail?: string;
  progress?: StageProgress;
}

/** Plan/Execute/Verify 阶段跟踪：事件与报告使用同一份阶段快照。 */
export class StageTracker {
  private readonly records: Record<AgentStage, StageRecord> = {
    plan: { stage: 'plan', status: 'pending' },
    execute: { stage: 'execute', status: 'pending' },
    verify: { stage: 'verify', status: 'pending' }
  };
  constructor(private readonly now: () => string = () => new Date().toISOString()) {}

  start(stage: AgentStage, detail?: string): void {
    const record = this.records[stage];
    record.status = 'active';
    record.startedAt = this.now();
    if (detail) record.detail = detail;
  }

  finish(stage: AgentStage, status: StageStatus, detail?: string): void {
    const record = this.records[stage];
    record.status = status;
    record.finishedAt = this.now();
    if (detail) record.detail = detail;
  }

  progress(stage: AgentStage, completed: number, total: number): void {
    this.records[stage].progress = { completed, total };
  }

  snapshot(): StageRecord[] {
    return (['plan', 'execute', 'verify'] as AgentStage[]).map(stage => {
      const record = this.records[stage];
      return {
        stage: record.stage,
        status: record.status,
        ...(record.startedAt ? { startedAt: record.startedAt } : {}),
        ...(record.finishedAt ? { finishedAt: record.finishedAt } : {}),
        ...(record.detail ? { detail: record.detail } : {}),
        ...(record.progress ? { progress: { ...record.progress } } : {})
      };
    });
  }
}
