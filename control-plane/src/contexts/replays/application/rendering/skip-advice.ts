import type { CalibrationShortfall } from '@replays/domain/services/replay-calibration';
import type { LastingSkipReason } from '@replays/domain/value-objects/search-skip-reason';

// What helps once the replay set has enough tasks but too few were replayed twice.
export const START_CALIBRATION =
  'start a calibration of the station, or raise the ceiling so a replay reaches more tasks';

export const SKIP_ADVICE: Readonly<
  Record<LastingSkipReason, readonly string[]>
> = {
  'ceiling-too-low': [
    'The search ceiling is too low to replay each task of the set for each candidate.',
    'Please raise the search ceiling in the search policy of the line.',
  ],
  'no-agent': [
    'No runner can start the harness of the search agent.',
    'Please set a harness for the station, or an agent in its search policy.',
  ],
  noisy: [
    'Success moves too much between repeats of the same runs. Spotlight cannot tell configs apart on the replay set.',
    'Please make the judge or the check of the station give the same result for the same work.',
  ],
  'judge-unstable': [
    'The judge of the station does not give the same verdict twice for the same run.',
    'Please make the claims of the judge more exact.',
  ],
  'replay-off-live': [
    'Replays of the live config do not track how people accepted its runs live, so Spotlight cannot trust replay scores at this station.',
    'Please fix what makes replays fail where live runs passed, then start a calibration again.',
  ],
  'replay-uncalibrated': [
    'Spotlight cannot tell whether replays of the live config track how people accepted its runs live: too few tasks were replayed twice.',
    `Please let more tasks be accepted at this station while its replay set has fewer than a calibration needs; once it has enough, ${START_CALIBRATION}.`,
  ],
  'control-underpowered': [
    'The replay set has too few tasks outside the pattern to bound how much a candidate could lose, given how often two replays of the live config disagree.',
    'Please let the replay set grow, start a calibration so the bound is sized from this station, or raise catastrophe_margin in the search block of the line.',
  ],
  'source-drifted': [
    "The station's file in the line's declared source does not say what the live config says, so a change Spotlight picks could not be written onto it as tested.",
    "Please apply the line from its declared source, or point the line's source at the repository and file it is applied from.",
  ],
  'flaky-checks': [
    'The check of the station gives a different result when it runs twice on the same change.',
    'Please fix the check of the station.',
  ],
};

// What helps a replay set with too few tasks: only more accepted work at the station.
export const moreAcceptedTasks = (has: number, needs: number): string => {
  const more = Math.max(1, needs - has);

  return `let ${more} more ${more === 1 ? 'task' : 'tasks'} be accepted at this station`;
};

// A replay cannot see a person's correction or another round at the station, so success is read only on tasks accepted as the station's first run left the work.
export const tooFewUncorrected = (
  tasks: number,
  uncorrected: number,
  needs: number,
): string =>
  `the replay set of the station has ${tasks} tasks, but people accepted only ${uncorrected} of them as the station's first run left the work; the others were corrected first or came back to the station for another round, which a replay cannot see, and Spotlight reads replay success on at least ${needs} accepted that way`;

export const MORE_UNCORRECTED =
  'let more tasks be accepted at this station on their first run, without a correction';

// What fixes each figure of a calibration that fell short of the standard.
const OFF_LIVE_FIXES: Readonly<Record<CalibrationShortfall, string>> = {
  success: 'fix what makes replays fail where live runs passed',
  discordance:
    'make two replays of the same task end alike: the judge and the check of the station must give the same result for the same work',
};

export const offLiveFixes = (
  shortfalls: readonly CalibrationShortfall[],
): string => shortfalls.map((each) => OFF_LIVE_FIXES[each]).join(', and ');
