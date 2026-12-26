import type { Replay } from '@replays/domain/aggregates/replay.aggregate';
import {
  type JudgingAttempt,
  SECOND_JUDGING,
} from '@replays/domain/value-objects/judging-attempt';

export type MonthJudging = 'every' | 'second' | 'none';

export type JudgedReplay = Pick<
  Replay,
  'searchId' | 'liveCandidate' | 'baseline'
>;

// Which judgings of a replay's runs the month of its line counts. Every one of a calibration outside a search (DOP-77). Of a check's baseline the second ones only: Spotlight asks for them to read the station's judge, and the month holds them while their verdicts are out; the check pays for the first ones. A search pays for its own, and a check for those of the candidate it replays.
export const monthJudgingOf = (replay: JudgedReplay): MonthJudging => {
  if (replay.searchId !== null || !replay.liveCandidate) {
    return 'none';
  }

  return replay.baseline ? 'second' : 'every';
};

// judging: which judging of the run it was; null for any other, as judging two runs side by side.
export const isCountedInMonth = (
  replay: JudgedReplay,
  judging: JudgingAttempt | null,
): boolean => {
  switch (monthJudgingOf(replay)) {
    case 'every':
      return true;
    case 'second':
      return judging === SECOND_JUDGING;
    case 'none':
      return false;
  }
};
