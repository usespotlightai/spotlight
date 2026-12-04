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

// What the brief asks a note to start with when the change is in the station config.
const MARKED =
  /^[\s*_#>]*station config\s*:(?!\s*(?:not|no|nothing|none|n\/a)\b)/i;

// The note puts the cause or the change in the config: "in the station prompt", "a change to the station config", "(station config, …".
const PLACED = /(?:\b(?:in|to|of|from)\s+(?:the\s+)?|\(\s*)$/i;

// Unless it says the opposite right before: "not in the station config", "nothing in the station prompt".
const DENIED = /\b(?:not|no|nothing|never|isn['’]t)\b(?:\s+\w+){0,2}\s*$/i;

// The agent's note says the cause is in the station config: its prompt, its skills or the rest of it.
export const namesStationConfig = (note: string): boolean =>
  MARKED.test(note) ||
  [...note.matchAll(STATION_CONFIG)].some((match) => {
    const before = note.slice(0, match.index);

    return PLACED.test(before) && !DENIED.test(before);
  });
