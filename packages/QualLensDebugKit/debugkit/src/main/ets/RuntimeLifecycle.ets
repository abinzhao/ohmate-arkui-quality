import { EventStore } from './EventStore';
import { errorText, validId } from './RuntimeTypes';

export interface RuntimeWork {
  id: string;
  start(): Promise<void>;
  stop(): Promise<void>;
  dispose(): Promise<void>;
}

/** Owns the collection resources for one HAP; all transitions share the same bounded queue. */
export class RuntimeLifecycle {
  private allowed: boolean;
  private events: EventStore;
  private work: RuntimeWork[] = [];
  private started: RuntimeWork[] = [];
  private tail: Promise<void> = Promise.resolve();
  private queued: number = 0;
  private sealed: boolean = false;
  private closing: boolean = false;
  private inconsistent: boolean = false;
  private disposal: Promise<void> | undefined = undefined;
  status: string = 'stopped';
  constructor(allowed: boolean, events: EventStore) { this.allowed = allowed; this.events = events; }
  register(work: RuntimeWork): void {
    if (this.sealed || this.closing || !validId(work.id) || this.work.length >= 16 ||
      this.work.some((entry: RuntimeWork) => entry.id === work.id)) { throw new Error('RUNTIME_REGISTRATION'); }
    this.work.push(work);
  }
  setRunning(active: boolean): Promise<void> {
    if (this.closing) { return Promise.reject(new Error('RUNTIME_DISPOSED')); }
    if (!this.allowed) { return Promise.resolve(); }
    if (this.queued >= 16) { return Promise.reject(new Error('RUNTIME_QUEUE_LIMIT')); }
    this.sealed = true; this.queued++;
    const next = this.tail.then(async () => {
      if (active && this.inconsistent) { throw new Error('RUNTIME_INCONSISTENT'); }
      if (active && this.status !== 'running') { await this.start(); }
      else if (!active && this.started.length) { await this.stop(); }
    });
    this.tail = next.then(() => { this.queued--; }, () => { this.queued--; });
    return next;
  }
  private async start(): Promise<void> {
    this.status = 'starting';
    try {
      for (const work of this.work) {
        // Include the currently starting resource: a rejected start may already own a partial subscription.
        this.started.push(work);
        await work.start();
      }
      this.status = 'running';
    } catch (error) {
      this.events.log('error', 'lifecycle', errorText(error as Error));
      try { await this.stop(); } catch (cleanup) {
        this.events.log('error', 'lifecycle', errorText(cleanup as Error));
      }
      throw error as Error;
    }
  }
  private async stop(): Promise<void> {
    this.status = 'stopping';
    let failure = '';
    const remaining: RuntimeWork[] = [];
    for (let index = this.started.length - 1; index >= 0; index--) {
      const work = this.started[index];
      try { await work.stop(); } catch (error) {
        remaining.unshift(work); failure += work.id + ': ' + errorText(error as Error) + '\n';
      }
    }
    this.started = remaining;
    this.status = failure ? 'inconsistent' : 'stopped';
    if (failure) { this.inconsistent = true; throw new Error(failure); }
  }
  dispose(): Promise<void> {
    if (this.disposal) { return this.disposal; }
    this.closing = true;
    this.disposal = this.tail.then(async () => {
      if (this.allowed) {
        try { if (this.started.length) { await this.stop(); } } catch (error) {
          this.events.log('error', 'lifecycle', errorText(error as Error));
        }
        for (let index = this.work.length - 1; index >= 0; index--) {
          try { await this.work[index].dispose(); } catch (error) {
            this.events.log('error', 'lifecycle', errorText(error as Error));
          }
        }
      }
      this.work = []; this.started = []; this.status = 'disposed';
    });
    return this.disposal;
  }
}
