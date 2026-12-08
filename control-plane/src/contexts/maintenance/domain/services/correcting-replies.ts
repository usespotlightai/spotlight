import type { Correction } from '@maintenance/domain/aggregates/correction.aggregate';

export const correctingRepliesOf = (
  corrections: readonly Correction[],
): ReadonlyMap<string, readonly number[]> => {
  const replies = new Map<string, number[]>();

  for (const each of corrections) {
    if (each.correctsByReply && each.notePosition !== null) {
      replies.set(each.runId.value, [
        ...(replies.get(each.runId.value) ?? []),
        each.notePosition,
      ]);
    }
  }

  return replies;
};
