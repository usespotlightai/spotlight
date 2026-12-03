import type { PatternAim } from '@replays/domain/value-objects/pattern-aim.vo';

const counted = (count: number, one: string, many: string): string =>
  `${count} ${count === 1 ? one : many}`;

// What the live config's replays showed of the pattern, in words, for the search brief and for why a pattern waits for a canary.
export const reproductionText = (aim: PatternAim): string | null => {
  const found = aim.reproduction;

  if (found === null) {
    return null;
  }
  if (found.scored === 0) {
    return 'No replay of the live config on the pattern’s tasks could be scored on its signal: the replay set held none of them that Spotlight could replay.';
  }

  return `The live config’s replays showed the pattern in ${found.shown} of ${counted(found.scored, 'replay', 'replays')} of ${counted(found.tasks, 'of its tasks', 'of its tasks')}, and in ${found.otherShown} of ${counted(found.otherScored, 'replay', 'replays')} of the other tasks.`;
};

export const notReplayProvable = (aim: PatternAim): string =>
  [
    aim.failureKind === 'rate'
      ? 'A replay cannot prove a fix for this pattern.'
      : 'The search could not tell whether a replay can prove a fix for this pattern.',
    reproductionText(aim),
    aim.failureKind === 'rate'
      ? 'It hits runs at random rather than recurring on its own tasks, so it waits for a canary on live tasks.'
      : 'Change the station config by hand, or dismiss the pattern.',
  ]
    .filter((each) => each !== null)
    .join(' ');
