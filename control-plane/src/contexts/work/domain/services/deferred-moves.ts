import type { TaskNoteKind } from '@work/domain/entities/task-note.entity';
import type { DeferredMove } from '@work/domain/value-objects/deferred-move.vo';

export interface DeferralFacts {
  readonly kind: TaskNoteKind;
  readonly approval: unknown;
  readonly deferredMove: DeferredMove | null;
}

// The deferred move that is still to make. One that waits for a closed pull request is dropped while the task has an open one: that one's own close or merge says where the task goes.
export const moveDue = (
  move: DeferredMove | null,
  hasUnsettledPullRequest: boolean,
): DeferredMove | null =>
  hasUnsettledPullRequest && move?.lapsesWithOpenPullRequest ? null : move;

const drops = (note: DeferralFacts): boolean =>
  note.kind === 'passed' || (note.kind === 'asked' && note.approval === null);

export const deferralIn = <T extends DeferralFacts>(
  notes: readonly T[],
  hasUnsettledPullRequest: boolean,
): T | null => {
  for (const note of [...notes].reverse()) {
    if (note.deferredMove !== null) {
      return moveDue(note.deferredMove, hasUnsettledPullRequest) ? note : null;
    }

    if (drops(note)) {
      return null;
    }
  }

  return null;
};

export const deferralWaitingIn = <T extends DeferralFacts>(
  notes: readonly T[],
  running: boolean,
  hasUnsettledPullRequest: boolean,
): T | null => (running ? deferralIn(notes, hasUnsettledPullRequest) : null);
