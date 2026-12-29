import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { TaskNoteKind } from '@work/domain/entities/task-note.entity';
import { closeHappening } from '@work/domain/value-objects/close-happening';
import type { DeferredMove } from '@work/domain/value-objects/deferred-move.vo';
import type { LineMap } from '@work/domain/value-objects/line-map.vo';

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

interface LastClose {
  readonly line: LineMap;
  readonly at: StationId;
  readonly merged: boolean;
}

// Whether a close says where the task goes: by a rule of its line, or, without one, by the person asked about a close that did not merge.
export const decides = (close: LastClose): boolean =>
  !close.merged ||
  close.line.reactionTo(closeHappening(close.merged), close.at) !== null;

// Whether the close that settles the last pull request of a task makes the move that waited for it. The line's rule for that close decides, not the one for an earlier close: where it leads elsewhere, or keeps the task, the happening of the close says what comes next.
export const releasesMoveTo = (
  waiting: StationId | null,
  last: LastClose,
): boolean =>
  !decides(last) ||
  (waiting !== null &&
    (last.line
      .reactionTo(closeHappening(last.merged), last.at)
      ?.to.equals(waiting) ??
      false));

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
