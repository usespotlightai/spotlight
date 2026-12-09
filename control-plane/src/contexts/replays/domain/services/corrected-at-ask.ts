import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

export interface AskingRun {
  readonly runId: RunId;
  readonly sentBackOnly: boolean;
  readonly replyToFirstAsk: number | null;
}

/**
 * A run that went on after asking a person is replayed up to its first ask
 * (R10-18), so it counts as sent back only when their reply to that ask
 * corrected it. A reply that answered its question, or one to a later ask,
 * leaves it out.
 */
export const correctedAtItsAsk = (
  run: AskingRun,
  correctingReplies: ReadonlyMap<string, readonly number[]>,
): boolean =>
  run.sentBackOnly &&
  run.replyToFirstAsk !== null &&
  (correctingReplies.get(run.runId.value)?.includes(run.replyToFirstAsk) ??
    false);
