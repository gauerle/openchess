import type { Write } from '../drill';
import { appendLog } from './db';
import { setAccepted } from './repertoire-store';

/**
 * Performs a drill session's writes one after the other, in the order given (an introduction's
 * log entry before its accepted moves, so a failure between them never leaves a stored move with
 * no introduction). On the first failure it calls `onError` once and skips every write after it:
 * the session no longer matches the stored log and must stop.
 */
export class DrillWriter {
  private chain: Promise<void> = Promise.resolve();
  private stopped = false;
  private readonly onError: (error: unknown) => void;

  constructor(onError: (error: unknown) => void) {
    this.onError = onError;
  }

  /** A write has failed; nothing more is written. */
  get failed(): boolean {
    return this.stopped;
  }

  /** Queues writes after those already queued. */
  push(writes: readonly Write[]): void {
    for (const write of writes) this.chain = this.chain.then(() => this.perform(write));
  }

  /** Resolves once every queued write is done or skipped. */
  idle(): Promise<void> {
    return this.chain;
  }

  private async perform(write: Write): Promise<void> {
    if (this.stopped) return;
    try {
      if (write.kind === 'log') await appendLog(write.entry);
      else await setAccepted(write.key, write.moves, 'introduced', write.ts);
    } catch (error) {
      this.stopped = true;
      this.onError(error);
    }
  }
}
