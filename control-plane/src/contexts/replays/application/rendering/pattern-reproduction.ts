import type {
  PatternAim,
  PatternRateCause,
} from '@replays/domain/value-objects/pattern-aim.vo';

const counted = (count: number, one: string, many: string): string =>
  `${count} ${count === 1 ? one : many}`;

// What the live config's replays showed of the pattern, in words, for the search brief and for why a pattern waits for a canary.
export const reproductionText = (aim: PatternAim): string | null => {
  const found = aim.reproduction;

  if (found === null) {
    return null;
  }
  const cause = aim.unmeasuredCause;

  if (cause === 'unstarted') {
    const all = found.scored + (found.unstarted ?? 0);

    return found.scored === 0
      ? `None of the ${counted(all, 'replay', 'replays')} of the pattern’s tasks started.`
      : `Only ${found.scored} of the ${all} replays of the pattern’s tasks started.`;
  }
  if (cause === 'unscored') {
    return `No replay of the live config on the pattern’s tasks could be scored on its signal; it scored ${counted(found.otherScored, 'replay', 'replays')} of other tasks.`;
  }

  return `The live config’s replays showed the pattern in ${found.shown} of ${counted(found.scored, 'replay', 'replays')} of ${counted(found.tasks, 'of its tasks', 'of its tasks')}, and in ${found.otherShown} of ${counted(found.otherScored, 'replay', 'replays')} of the other tasks.`;
};

const RATE_CAUSES: Readonly<Record<PatternRateCause, string>> = {
  rare: 'It showed in fewer than half the replays of its own tasks, so it does not recur on them, and a replay cannot tell a fix from chance.',
  unbound:
    'It showed no more often on its own tasks than on the other tasks, yet not on enough replays of both to count as showing across the station, so a replay cannot single out a fix.',
  'too-few':
    'It showed on every replay, but on too few tasks or replays to tell from chance.',
};

// Stopped as not-replay-provable: a rate failure, which waits for a canary.
export const notReplayProvable = (aim: PatternAim): string =>
  [
    'A replay cannot prove a fix for this pattern.',
    reproductionText(aim),
    aim.rateCause && RATE_CAUSES[aim.rateCause],
    'It waits for a canary on live tasks.',
  ]
    .filter((each) => each !== null)
    .join(' ');

// Stopped as pattern-unmeasured: no verdict on the pattern, so it is searched again later.
export const patternUnmeasured = (aim: PatternAim): string =>
  [
    'The search could not tell whether a replay can prove a fix for this pattern.',
    reproductionText(aim),
    'Spotlight asks for another search after a day.',
  ]
    .filter((each) => each !== null)
    .join(' ');

// Sent on to a canary by its own seed at a quiet station: what the seed showed, and why replay could not prove a fix there.
export const seededForCanary = (aim: PatternAim): string | null => {
  if (!aim.provesOnCanary || aim.reproduction === null) {
    return null;
  }

  const why = aim.rateCause
    ? RATE_CAUSES[aim.rateCause]
    : aim.failureKind === 'unmeasured'
      ? null
      : 'Too few of the tasks it held out could decide whether a change cuts it.';

  return [reproductionText(aim), why].filter((each) => each !== null).join(' ');
};
