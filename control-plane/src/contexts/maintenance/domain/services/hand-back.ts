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

// The station's name between the words and the config: "the Implementation station prompt".
const NAMED_BEFORE = /(?<=((?:\b[A-Z][\w'’-]*\s+){1,3}))/y;

// The note puts the cause or the change in the config: "in the station prompt", "a change to the station config", "(station config, …", "Cause is the Implementation station prompt".
const PLACED_BEFORE =
  /(?<=(?:\b(?:in|to|of|from)\s+|\bcaused\s+by\s+|\bcause\s+(?:is|was)\s+|\(\s*)(?:the\s+)?)/iy;

// Unless the same clause says the opposite before it: "not in the station config", "nothing to change in the station prompt", "not caused by the station prompt".
const CLAUSE_END_OR_DENIAL =
  /[.,;:!?\n]|\b(?:but|and|so)\b|\b(?<denied>not|no|nothing|never|isn['’]t|unrelated)\b/gi;

const placeBefore = (note: string, config: number): number => {
  NAMED_BEFORE.lastIndex = config;

  return config - (NAMED_BEFORE.exec(note)?.[1]?.length ?? 0);
};

const isPlaced = (note: string, at: number): boolean => {
  PLACED_BEFORE.lastIndex = at;

  return PLACED_BEFORE.test(note);
};

const putsInStationConfig = (note: string): boolean => {
  const turns = [...note.matchAll(CLAUSE_END_OR_DENIAL)];
  let next = 0;
  let denied = false;

  return [...note.matchAll(STATION_CONFIG)]
    .map((match) => placeBefore(note, match.index))
    .filter((at) => isPlaced(note, at))
    .some((at) => {
      for (
        let turn = turns[next];
        turn !== undefined && turn.index < at;
        turn = turns[next]
      ) {
        denied = turn.groups?.denied !== undefined;
        next += 1;
      }

      return !denied;
    });
};

// The agent's note says the cause is in the station config: its prompt, its skills or the rest of it.
export const namesStationConfig = (note: string): boolean =>
  MARKED.test(note) || putsInStationConfig(note);
