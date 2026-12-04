import { HANDOVER_TO_FINISH } from '@shared-kernel/domain/value-objects/handover-word';

// What the agent of a maintenance task suggests when it hands the task back to a person without a change: `--suggest done` when the pattern is already fixed, `--suggest elsewhere` when its cause is not in the code it works on.
// The runner accepts it as protocol.HandoverElsewhere.
export const HANDED_BACK_ELSEWHERE = 'elsewhere';

export type HandBackOutcome = 'fixed' | 'elsewhere';

export const handBackOutcomeOf = (
  suggest: string | null,
): HandBackOutcome | null => {
  const word = (suggest ?? '').trim().toLowerCase();

  if (word === HANDOVER_TO_FINISH) {
    return 'fixed';
  }

  return word === HANDED_BACK_ELSEWHERE ? 'elsewhere' : null;
};
