import type {
  CalibrationCaveat,
  CaveatProgress,
} from '@replays/domain/services/calibration-status';
import type { ClaimFlips } from '@replays/domain/services/claim-flips';
import { MOST_FLIPPED } from '@replays/domain/services/judge-claim-tightening';
import {
  CALIBRATION_SHORTFALLS,
  type CalibrationShortfall,
  refusedOnSentBackSeen,
} from '@replays/domain/services/replay-calibration';
import type { SearchWarning } from '@replays/domain/services/search-warnings';
import { JUDGE_UNSTABLE_BELOW } from '@replays/domain/services/set-health';
import type {
  DeclinedClaimResult,
  DeclinedJudgeClaim,
} from '@replays/domain/value-objects/declined-judge-claim';
import type { LastingSkipReason } from '@replays/domain/value-objects/search-skip-reason';
import { startOf } from '@shared-kernel/domain/cut';
import { itemAt } from '@shared-kernel/domain/item-at';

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
    'Two replays of the live config on the same task disagree too often, so Spotlight cannot tell configs apart on the replay set.',
    'Please make two replays of the same task end alike: the judge and the check of the station must give the same result for the same work.',
  ],
  'judge-unstable': [
    'The judge of the station does not give the same verdict twice for the same run.',
    'Please make the claims of the judge more exact.',
  ],
  'replay-off-live': [
    'Replays of the live config do not agree with what people decided on its first runs, so Spotlight cannot trust replay scores at this station.',
    'Please fix what makes replays fail where live runs passed, then start a calibration again.',
  ],
  'replay-uncalibrated': [
    'Spotlight cannot tell whether replays of the live config agree with what people decided on its first runs: too few tasks were replayed twice.',
    `Please merge or accept more tasks at this station while its replay set has fewer than a calibration needs; once it has enough, ${START_CALIBRATION}.`,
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

// What helps a replay set with too few tasks: only more merged or accepted work at the station.
export const moreMergedOrAcceptedTasks = (
  has: number,
  needs: number,
): string => {
  const more = Math.max(1, needs - has);

  return `merge or accept ${more} more ${more === 1 ? 'task' : 'tasks'} at this station`;
};

export interface SideCounts {
  readonly tasks: number;
  readonly uncorrected: number;
  readonly sentBack: number;
  readonly minTasks: number;
  readonly minSideTasks: number;
}

// A replay should succeed on a first run people accepted as it was, and fail on one they sent back or corrected; each side is read once it has enough tasks.
export const tooFewSides = ({
  tasks,
  uncorrected,
  sentBack,
  minTasks,
  minSideTasks,
}: SideCounts): string =>
  `the replay set of the station has ${tasks} tasks, but too few of their first runs at the station were decided to read a calibration: people accepted ${uncorrected} as the first run left the work and sent back or corrected ${sentBack}; Spotlight reads a side once it has ${minSideTasks} tasks and needs ${minTasks} across both`;

// A station judged on the handover question reads its claims against runs people sent back, so it calibrates only once it has enough.
export const NEEDS_SENT_BACK =
  'Calibrating this station needs runs people sent back.';

export const sentBackNeeded = (
  sentBack: number,
  minSideTasks: number,
): string =>
  `Sent back: ${sentBack} of ${minSideTasks} needed. Please send back first runs the station gets wrong.`;

export const sentBackLackSaid = (sentBack: number, needed: number): string =>
  `Calibration needs ${needed} runs people sent back; this station has ${sentBack}.`;

export const MORE_DECIDED =
  'let more tasks be decided at this station on their first run, accepted or sent back';

type OffLive = Extract<SearchWarning, { readonly kind: 'replay-off-live' }>;

const MOST_DECIMALS = 3;

const shownAt = (share: number, decimals: number): number =>
  Number((share * 100).toFixed(decimals));

// A bar as it is set: 12.5%, never 13%, as a count beside it is read against it.
export const barSaid = (bar: number): string =>
  `${shownAt(bar, MOST_DECIMALS)}%`;

// A figure and the bar it is read against, the figure with as many decimals as it takes to show on which side of the bar it is: 79.5% against 80%, never 80% against 80%.
export const againstBar = (
  share: number,
  bar: number,
): { readonly figure: string; readonly bar: string } => {
  let decimals = 0;

  while (
    decimals < MOST_DECIMALS &&
    Math.sign(shownAt(share, decimals) - shownAt(bar, MOST_DECIMALS)) !==
      Math.sign(share - bar)
  ) {
    decimals += 1;
  }

  return { figure: `${shownAt(share, decimals)}%`, bar: barSaid(bar) };
};

const MAX_CLAIM = 120;

const quoted = (claim: string): string =>
  `“${claim.length > MAX_CLAIM ? `${startOf(claim, MAX_CLAIM - 1)}…` : claim}”`;

// "the claim A", or "the claims A, B and C", of a kind.
const listed = (kind: string, claims: readonly string[]): string | null => {
  const last = itemAt(claims, claims.length - 1);

  if (last === undefined) {
    return null;
  }

  return claims.length === 1
    ? `the ${kind} ${last}`
    : `the ${kind}s ${claims.slice(0, -1).join(', ')} and ${last}`;
};

// The judge fails replays of work people accepted: its comparison with the accepted run fails some, and the claims it failed most may ask more than the team does; a must-hold one fails a run on its own.
export const judgeStricterThanTeam = (warning: OffLive): string => {
  const said = `the judge fails work people accepted (${warning.runs - warning.succeeded} of ${warning.runs} replays of first runs they accepted as they were; Spotlight needs at least ${barSaid(warning.minSuccess)} to succeed)`;
  const named = (mustHold: boolean): readonly string[] =>
    warning.missedClaims
      .filter((each) => each.mustHold === mustHold)
      .map((each) => `${quoted(each.claim)} (failed in ${each.failed})`);
  const mustHold = named(true);
  const mustHoldSaid = listed('must-hold claim', mustHold);
  const othersSaid = listed('claim', named(false));
  const parts = [
    ...(warning.referenceMisses > 0
      ? [
          `the comparison with the accepted run failed in ${warning.referenceMisses}`,
        ]
      : []),
    ...(mustHoldSaid === null
      ? []
      : [
          mustHold.length === 1
            ? `${mustHoldSaid} fails a run on its own`
            : `${mustHoldSaid} each fail a run on their own`,
        ]),
    ...(othersSaid === null
      ? []
      : [`${othersSaid} may be stricter than the team`]),
  ];

  return parts.length === 0 ? said : `${said} — ${parts.join('; ')}`;
};

export const sentBackSuccessOf = (
  warning: Pick<OffLive, 'sentBackRuns' | 'sentBackSucceeded'>,
): number =>
  warning.sentBackRuns > 0
    ? warning.sentBackSucceeded / warning.sentBackRuns
    : 0;

// What a reading's sent-back side scored: the work people sent back as they received it, or on an older reading replays of it (R11-P3-18).
export const sentBackScoredOf = (
  warning: Pick<OffLive, 'sentBackRuns' | 'sentBackMeasure'>,
): string =>
  warning.sentBackMeasure === 'own-work'
    ? `${runsOf(warning.sentBackRuns)} people sent back, as they received ${warning.sentBackRuns === 1 ? 'it' : 'them'}`
    : `${warning.sentBackRuns} ${warning.sentBackRuns === 1 ? 'replay' : 'replays'} of first runs people sent back`;

export const judgeLooserThanTeam = (warning: OffLive): string =>
  refusedOnSentBackSeen(warning)
    ? `the judge passed every sent-back task it saw (${warning.sentBackSucceeded} of ${sentBackScoredOf(warning)})`
    : `the judge passes work people sent back (it passed ${warning.sentBackSucceeded} of ${sentBackScoredOf(warning)}; Spotlight allows at most ${barSaid(warning.maxSentBackSuccess)})`;

const tasksCount = (count: number): string =>
  count === 0 ? 'no task' : `only ${count} ${count === 1 ? 'task' : 'tasks'}`;

// A reading that decided on one side says which, and why the other was left out; one refused on the other says that instead.
export const oneSidedReading = (
  warning: Pick<
    OffLive,
    | 'shortfalls'
    | 'sidesRead'
    | 'sentBackRuns'
    | 'sentBackSucceeded'
    | 'uncorrectedTasks'
    | 'sentBackTasks'
    | 'minSideTasks'
  >,
): string | null => {
  const { sidesRead, uncorrectedTasks, sentBackTasks, minSideTasks } = warning;

  if (sidesRead.length !== 1 || refusedOnSentBackSeen(warning)) {
    return null;
  }

  return sidesRead[0] === 'accepted'
    ? `the reading decided on the accepted side alone: ${tasksCount(sentBackTasks)} had a first run people sent back or corrected, and a side needs ${minSideTasks}`
    : `the reading decided on the sent-back side alone: people accepted ${tasksCount(uncorrectedTasks)} as their first run left the work, and a side needs ${minSideTasks}`;
};

// The figures that fell short, then the others.
export const shortfallsFirst = (
  shortfalls: readonly CalibrationShortfall[],
): readonly CalibrationShortfall[] => [
  ...CALIBRATION_SHORTFALLS.filter((each) => shortfalls.includes(each)),
  ...CALIBRATION_SHORTFALLS.filter((each) => !shortfalls.includes(each)),
];

// What fixes each figure of a calibration that fell short of the standard.
const OFF_LIVE_FIXES: Readonly<Record<CalibrationShortfall, string>> = {
  success:
    'loosen the claims the judge fails on accepted work to what the team accepts, or fix what makes replays fail where live runs passed',
  'sent-back':
    'give the judge a claim for what people send work back for, so it fails that work too',
  discordance:
    'make two replays of the same task end alike: the judge and the check of the station must give the same result for the same work',
};

const declinedResultSaid = (result: DeclinedClaimResult): string =>
  result.kind === 'accepted-worse'
    ? `accepted replays succeeded ${result.succeeded} of ${result.runs}, down from ${result.succeededBefore} of ${result.runsBefore}`
    : `the judge still passed ${result.passed} of ${result.runs} sent-back runs`;

// A claim Spotlight already tried for the sent-back side and declined, said in place of the advice to add one (R11-P3-17).
export const declinedClaimSaid = ({ at, result }: DeclinedJudgeClaim): string =>
  `Spotlight tried a judge claim on ${at.toISOString().slice(0, 10)} and declined it${result === null ? '' : `: ${declinedResultSaid(result)}`}.`;

// How often two replays of the same task disagreed, against what A/A allows: one sentence wherever noise is read.
export const discordanceSaid = (
  count: number,
  of: number,
  maxDiscordance: number,
): string => {
  const { figure, bar } = againstBar(count / of, maxDiscordance);

  return count / of > maxDiscordance
    ? `Two replays of the same task disagreed on ${figure} of ${of} tasks; Spotlight allows at most ${bar}.`
    : `Two replays of the same task disagreed on ${figure} of ${of} tasks, within the ${bar} Spotlight allows.`;
};

type JudgeUnstable = Extract<
  SearchWarning,
  { readonly kind: 'judge-unstable' }
>;

const runsOf = (count: number): string =>
  `${count} ${count === 1 ? 'run' : 'runs'}`;

const flippedOf = (flips: readonly ClaimFlips[]): string =>
  flips.length > 0
    ? ` The claims whose result changed most between the two verdicts: ${flips
        .slice(0, MOST_FLIPPED)
        .map((each) => `${quoted(each.claim)} in ${runsOf(each.flipped)}`)
        .join('; ')}.`
    : '';

const minuteOf = (at: string): string =>
  `${at.slice(0, 16).replace('T', ' ')} UTC`;

// Figures read on a replay older than the station's reading, or under its config before, say so.
const olderOf = ({
  readAt,
  newerAt,
  earlierConfig,
  measuring,
}: JudgeUnstable): string => {
  if (earlierConfig && readAt !== undefined) {
    const now = measuring
      ? ' A calibration that judges runs twice is reading it now.'
      : newerAt !== undefined && newerAt !== null
        ? ` The station's newer reading (${minuteOf(newerAt)}) is not judged twice yet; Spotlight reads the judge on it once it is.`
        : '';

    return ` These figures come from a replay that ended ${minuteOf(readAt)}, under the config before the live one: the judge changed since, and no replay of the live config has judged runs twice yet.${now}`;
  }

  return readAt !== undefined && newerAt !== undefined && newerAt !== null
    ? ` These figures come from a replay that ended ${minuteOf(readAt)}, before the station's newer reading (${minuteOf(newerAt)}), whose runs are not judged twice yet.`
    : '';
};

const stillJudged = ({ pending = 0 }: JudgeUnstable): boolean => pending > 0;

const toComeOf = ({ pending = 0 }: JudgeUnstable): string =>
  pending > 0
    ? ` ${pending} second ${pending === 1 ? 'verdict is' : 'verdicts are'} still to come.`
    : '';

// Claims found wanting on a part of the second verdicts may turn out exact enough, so nobody is asked to change them yet.
const STILL_JUDGED = [
  'So far, the judge of the station gives different verdicts for the same run too often.',
  'Please leave the claims of the judge as they are for now: once all second verdicts are in, the station page says whether the claims need to be more exact.',
] as const;

export const judgeUnstableSaid = (warning: JudgeUnstable | null): string =>
  warning !== null && stillJudged(warning)
    ? STILL_JUDGED[0]
    : SKIP_ADVICE['judge-unstable'][0];

// How often the judge agreed with itself against its bar, and the least stable claims, unless they were the claims of the config before.
export const judgeUnstableFigures = (
  warning: JudgeUnstable,
  flips: readonly ClaimFlips[],
): string => {
  const { figure, bar } = againstBar(warning.agreement, JUDGE_UNSTABLE_BELOW);
  const judged = stillJudged(warning)
    ? `has judged ${runsOf(warning.compared)} twice so far`
    : `judged ${runsOf(warning.compared)} twice`;

  return `Calibration ${judged}, and the two verdicts agreed for ${Math.round(warning.agreement * warning.compared)} of them (${figure}).${toComeOf(warning)} Spotlight needs at least ${bar}.${olderOf(warning)}${warning.earlierConfig ? '' : flippedOf(flips)}`;
};

// A judge read under the config before waits on a calibration of the live one; one running needs nothing more.
const UNMEASURED_JUDGE_ASKED =
  'Please start a calibration of the station: while the judge is unmeasured, it judges each run twice.';

export const judgeUnstableAsked = (warning: JudgeUnstable | null): string =>
  warning?.earlierConfig
    ? warning.measuring
      ? 'Spotlight looks again once that calibration ends.'
      : UNMEASURED_JUDGE_ASKED
    : warning !== null && stillJudged(warning)
      ? STILL_JUDGED[1]
      : (SKIP_ADVICE['judge-unstable'][1] ?? '');

// What the judge-unstable refusal says, with its figures, then what helps.
export const judgeUnstableAdvice = (
  warning: JudgeUnstable | null,
  flips: readonly ClaimFlips[],
): readonly [string, string] => {
  const said = judgeUnstableSaid(warning);

  return [
    warning === null ? said : `${said} ${judgeUnstableFigures(warning, flips)}`,
    judgeUnstableAsked(warning),
  ];
};

type Noisy = Extract<SearchWarning, { readonly kind: 'noisy' }>;

export const noisyReason = (warning: Noisy | null): string => {
  const [said, fix] = SKIP_ADVICE.noisy;

  return warning === null || warning.pairedTasks === 0
    ? `${said} ${fix}`
    : `${said} ${discordanceSaid(warning.discordantTasks, warning.pairedTasks, warning.maxDiscordance)} ${fix}`;
};

type Borderline = Extract<
  SearchWarning,
  { readonly kind: 'replay-borderline' }
>;

const nearBar = (
  warning: Borderline,
  { figure, count, of }: Borderline['borderlines'][number],
): string => {
  switch (figure) {
    case 'success':
      return `the accepted side sits within sampling error of its bar (${count} of ${of} replays of first runs people accepted succeeded; Spotlight needs at least ${barSaid(warning.minSuccess)})`;
    case 'sent-back':
      return `the sent-back side sits within sampling error of its bar (${count} of ${of} replays of first runs people sent back or corrected succeeded; Spotlight allows at most ${barSaid(warning.maxSentBackSuccess)})`;
    case 'discordance':
      return `A/A discordance sits within sampling error of its bar (two replays of the same task disagreed on ${count} of ${of} tasks; Spotlight allows at most ${barSaid(warning.maxDiscordance)})`;
  }
};

const BORDERLINE_NEXT = {
  settled: 'Spotlight searches the station anyway',
  growing:
    "Spotlight first replays more of the set's tasks to read it again, then searches the station with any caveat that reading leaves",
  measuring: 'A calibration of the station is reading it again now',
} as const;

// Replays a reading left out because they failed before their agent took a turn, such as on a rejected credential (R11-P3-14).
const unreachedText = (unreachedRuns = 0): string | null =>
  unreachedRuns === 0
    ? null
    : `${unreachedRuns} of its replays never reached the agent, so the reading leaves ${unreachedRuns === 1 ? 'it' : 'them'} out.`;

// First runs a reading left out because people sent them back only for a conflict with their base, which no replay meets (R11-P3-47).
const conflictOnlyText = (conflictOnlyRuns = 0): string | null =>
  conflictOnlyRuns === 0
    ? null
    : `${conflictOnlyRuns === 1 ? '1 run was' : `${conflictOnlyRuns} runs were`} sent back only for a conflict with the base, which no replay meets, so the reading leaves ${conflictOnlyRuns === 1 ? 'it' : 'them'} out.`;

// First runs a reading left out because their work came back with nothing faulting their own change, such as checks that failed (R11-P3-49).
const unattributedText = (unattributedRuns = 0): string | null =>
  unattributedRuns === 0
    ? null
    : `${unattributedRuns === 1 ? '1 run came' : `${unattributedRuns} runs came`} back with nothing faulting ${unattributedRuns === 1 ? 'its' : 'their'} own change, so the reading leaves ${unattributedRuns === 1 ? 'it' : 'them'} out.`;

// What a reading left out of its sides, one sentence each.
export const leftOutText = (reading: {
  readonly unreachedRuns?: number;
  readonly conflictOnlyRuns?: number;
  readonly unattributedRuns?: number;
}): readonly string[] =>
  [
    unreachedText(reading.unreachedRuns),
    conflictOnlyText(reading.conflictOnlyRuns),
    unattributedText(reading.unattributedRuns),
  ].filter((each) => each !== null);

// A reading that misses a bar by less than its own sampling error, on every task the set could give it, or on the more a calibration reads now.
export const calibratedWithCaveat = (
  warning: Borderline,
  progress: CaveatProgress = null,
): string =>
  [
    `Calibrated with a caveat: ${CALIBRATION_SHORTFALLS.flatMap((figure) =>
      warning.borderlines.filter((each) => each.figure === figure),
    )
      .map((each) => nearBar(warning, each))
      .join(
        ', and ',
      )}. ${BORDERLINE_NEXT[progress ?? 'settled']}; its replay scores may track live runs less closely than the standard asks.`,
    ...leftOutText(warning),
  ].join(' ');

// What a search says about the calibration of its station, whenever that is not plainly calibrated.
export const calibrationCaveatText = (
  caveat: CalibrationCaveat,
  progress: CaveatProgress = null,
): string => {
  const reading =
    progress === 'measuring'
      ? 'A calibration of the station is reading it now.'
      : null;

  switch (caveat.kind) {
    case 'replay-borderline':
      return calibratedWithCaveat(caveat, progress);
    case 'replay-previous-judge':
      return `Calibrated under the previous judge: the station's judge changed since its last calibration on ${caveat.measuredAt.toISOString().slice(0, 10)}, and Spotlight has not calibrated the new judge yet, so replay scores may track live runs differently. ${reading ?? 'Start a calibration of the station to read it again.'}`;
    case 'replay-unread':
      return `Not calibrated: no reading shows that replays of the station's live config track what people decided on its first runs, so replay scores may not track live runs. ${reading ?? 'Start a calibration of the station to read it.'}`;
    case 'replay-claim-on-pattern':
      return `Calibrated with a caveat: Spotlight set aside ${caveat.olderRuns} accepted ${caveat.olderRuns === 1 ? 'run' : 'runs'} from before ${caveat.since.toISOString().slice(0, 10)} that miss only the pattern's own claim, which people send work back for now.`;
    case 'replay-noise-on-pattern': {
      const { inside, outside, maxDiscordance } = caveat;
      const own = againstBar(inside.count / inside.of, maxDiscordance);
      const others = againstBar(outside.count / outside.of, maxDiscordance);

      return `Calibrated with a caveat: two replays of the same task disagreed on ${own.figure} of the pattern's ${inside.of} own tasks and ${others.figure} of the ${outside.of} others; Spotlight allows at most ${own.bar}. The noise sits on the pattern's tasks, so a fix for the pattern may remove it; Spotlight searches anyway.`;
    }
  }
};

export const offLiveFixes = (
  shortfalls: readonly CalibrationShortfall[],
): string =>
  CALIBRATION_SHORTFALLS.filter((each) => shortfalls.includes(each))
    .map((each) => OFF_LIVE_FIXES[each])
    .join(', and ');
