import type { AcceptedChange } from '../data/repertoire-store';

/** The question before an edit that drops learned cards (DIRECTIVES.md 1.14 §4.2). */
export function dropWarning(n: number): string {
  return `This removes ${n} learned card${n === 1 ? '' : 's'} from your repertoire. Their history is kept if you switch back.`;
}

export interface EditFlowDeps<C> {
  /** How many learned cards the change would drop from the repertoire. */
  learnedDropped: (change: C) => number;
  /** Stores the change. */
  save: (change: C) => Promise<void>;
}

/**
 * Changes that may drop learned cards: the line builder's edits (DIRECTIVES.md 1.14 §4.2) and
 * settings (1.15). A change that drops learned cards waits for "Change it" or "Cancel" (`pending`);
 * any other change is saved at once.
 */
export class EditFlow<C = AcceptedChange> {
  pending?: { change: C; text: string };
  private readonly deps: EditFlowDeps<C>;

  constructor(deps: EditFlowDeps<C>) {
    this.deps = deps;
  }

  /** Saves the change, or asks first when it drops learned cards. Rejects when the save fails. */
  async request(change: C): Promise<'saved' | 'asked'> {
    const n = this.deps.learnedDropped(change);
    if (n > 0) {
      this.pending = { change, text: dropWarning(n) };
      return 'asked';
    }
    delete this.pending;
    await this.deps.save(change);
    return 'saved';
  }

  /** "Change it": saves the pending change. The question closes either way; a failed save rejects. */
  async confirm(): Promise<void> {
    const pending = this.pending;
    delete this.pending;
    if (pending) await this.deps.save(pending.change);
  }

  /** "Cancel": nothing is stored. */
  cancel(): void {
    delete this.pending;
  }
}
