import { HANDOVER_TO_FINISH } from '@shared-kernel/domain/value-objects/handover-word';

// What the agent of a maintenance task suggests when it hands the task back to a person without a change: `--suggest done` when the pattern is already fixed, `--suggest elsewhere` when its cause is not in the code it works on.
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

const STATION_CONFIG =
  /\bstation(?:['’]s)?\s+(?:config(?:uration)?|prompt|skills?)\b/gi;

// A "not" or "no" earlier in the same clause denies that the cause is there.
const DENIED =
  /\b(?:not|no|nor|never|nothing|none|isn['’]t|outside)\b[^.;:!?\n]*$/i;

// The agent's note says the cause is in the station config: its prompt, its skills or the rest of it.
export const namesStationConfig = (note: string): boolean =>
  [...note.matchAll(STATION_CONFIG)].some(
    (match) => !DENIED.test(note.slice(0, match.index)),
  );
