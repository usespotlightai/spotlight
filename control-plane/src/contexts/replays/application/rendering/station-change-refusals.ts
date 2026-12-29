import type { StationChangeRefusal } from '@replays/application/contracts/station-change-tests.contract';
import { ROOM_RETURNS } from '@replays/application/rendering/room-returns.text';
import {
  againstBar,
  discordanceSaid,
  judgeLooserThanTeam,
  judgeStricterThanTeam,
  judgeUnstableAdvice,
  MORE_DECIDED,
  NEEDS_SENT_BACK,
  noisyReason,
  moreMergedOrAcceptedTasks,
  offLiveFixes,
  oneSidedReading,
  type SideCounts,
  SKIP_ADVICE,
  START_CALIBRATION,
  sentBackNeeded,
  sentBackScoredOf,
  sentBackSuccessOf,
  shortfallsFirst,
  tooFewSides,
} from '@replays/application/rendering/skip-advice';
import type { CalibrationStart } from '@replays/application/services/replay-calibrations.service';
import type { ClaimFlips } from '@replays/domain/services/claim-flips';
import type {
  PricedFrom,
  SearchShortfall,
} from '@replays/domain/services/comparable-sample';
import {
  type CalibrationShortfall,
  uncalibratedCauseOf,
} from '@replays/domain/services/replay-calibration';
import type { SpendPool } from '@replays/domain/services/search-month';
import type { SearchWarning } from '@replays/domain/services/search-warnings';
import type { CanaryMonth } from '@replays/domain/value-objects/canary-month';
import { FEWEST_SEARCH_TASKS } from '@replays/domain/value-objects/held-out-split.vo';
import {
  MAX_CEILING,
  type Money,
} from '@replays/domain/value-objects/money.vo';
import type { SetHolder } from '@replays/domain/value-objects/set-holder';
import type { SourceDrift } from '@replays/domain/value-objects/source-drift';

interface RequestLimit {
  readonly perDay: number;
  readonly resetsAt: Date;
}

// How the station's file in the line's declared source differs from the live config.
type SourceDriftDetail = Extract<
  SourceDrift,
  { readonly kind: 'drifted' | 'unwritable' }
>;

export interface RefusalDetail {
  readonly drift?: SourceDriftDetail;
  readonly requestLimit?: RequestLimit;
  readonly warning?: SearchWarning | null;
  readonly claimFlips?: readonly ClaimFlips[];
  readonly shortfall?: SearchShortfall | null;
  readonly patternCost?: PatternCost;
  readonly month?: MonthRoom;
  // What the month gets back at most once the station's scheduled search ends, when the search asked for would have replaced it.
  readonly scheduledKeeps?: Money | null;
  /** The tasks a search could split, when there were too few. */
  readonly setTasks?: SplitTasks | null;
  readonly liveRuns?: LiveRunsAwaited | null;
  readonly holder?: SetHolder | null;
  readonly control?: ControlShortfall | null;
  readonly revert?: PendingRevert | null;
  // A fix for a pattern joins no search, not even one that still takes candidates.
  readonly needsOwnSearch?: boolean;
  // The station changed each time the search was about to start, so no search refuses it.
  readonly keptChanging?: boolean;
}

// Spotlight's revert of a pick that made the station worse: open, its link null until it opens, or closed by a person while the pick is still live.
export interface PendingRevert {
  readonly open: boolean;
  readonly url: string | null;
}

// The control tasks gate (b) has, against what bounding a loss within the line's margin needs at the measured A/A discordance.
export interface ControlShortfall {
  readonly tasks: number;
  // Gate (b) leaves out the pattern's own tasks.
  readonly outsidePattern: boolean;
  readonly needed: number;
  readonly discordance: number;
  readonly margin: number;
}

// The live runs a new live config has had, and needs before its calibration is priced from them.
export interface LiveRunsAwaited {
  readonly runs: number;
  readonly needed: number;
}

// What the line's searches, or its canary proposals and canaries, committed this month, against what a new one plans to spend.
export interface MonthRoom {
  readonly pool: SpendPool;
  readonly committed: Money;
  readonly ceiling: Money;
  readonly planned: Money;
  // What the line's task runs cost over the sizing window, when Spotlight sized the search month from it.
  readonly sizedFrom: Money | null;
  // A canary month Spotlight sizes is capped by the line's search month, so raising or setting monthly_ceiling makes room.
  readonly canaryMonth?: CanaryMonth['kind'];
  // Whether the search fits once the second judgings under way have their verdicts.
  readonly awaitsVerdicts?: boolean;
}

// What replaying a pattern's tasks first, in pairs, would cost the seed, and the search ceiling whose seed share pays for it.
interface PatternCost {
  readonly tasks: number;
  readonly runs: number;
  readonly perRun: Money;
  readonly needed: Money;
  // Judging those runs, which the search ceiling pays for too; null until the station's judge is priced.
  readonly judging: Money | null;
  readonly ceiling: Money;
  readonly searchCeiling?: Money;
  readonly searchCeilingNow?: Money;
}

// The tasks of the set a search splits: all of them, or, proposing for a canary, those outside the pattern's.
export interface SplitTasks {
  readonly tasks: number;
  readonly outsidePattern: boolean;
}

const NO_DETAIL: RefusalDetail = {};

const advised = (reason: keyof typeof SKIP_ADVICE): string =>
  SKIP_ADVICE[reason].join(' ');

const day = (at: Date): string => at.toISOString().slice(0, 10);

const time = (at: Date): string =>
  `${day(at)} ${at.toISOString().slice(11, 16)} UTC`;

const percent = (value: number): string => `${Math.round(value * 100)}%`;

const runsOf = (count: number): string =>
  `${count} ${count === 1 ? 'run' : 'runs'}`;

const judgeUnstable = (detail: RefusalDetail): string =>
  judgeUnstableAdvice(
    detail.warning?.kind === 'judge-unstable' ? detail.warning : null,
    detail.claimFlips ?? [],
  ).join(' ');

type OffLive = Extract<SearchWarning, { readonly kind: 'replay-off-live' }>;

const offLiveFigures = (warning: OffLive): readonly string[] => {
  const { shortfalls, sidesRead } = warning;
  const accepted = againstBar(warning.success, warning.minSuccess);
  const sentBack = againstBar(
    sentBackSuccessOf(warning),
    warning.maxSentBackSuccess,
  );
  const figures: Readonly<Record<CalibrationShortfall, string | null>> = {
    success: shortfalls.includes('success')
      ? `${capitalized(judgeStricterThanTeam(warning))}.`
      : sidesRead.includes('accepted')
        ? `Replays of first runs people accepted succeeded in ${accepted.figure} of ${runsOf(warning.runs)}, enough against the ${accepted.bar} Spotlight needs.`
        : null,
    'sent-back': shortfalls.includes('sent-back')
      ? `${capitalized(judgeLooserThanTeam(warning))}.`
      : sidesRead.includes('sent-back')
        ? `The judge passed ${sentBack.figure} of ${sentBackScoredOf(warning)}, within the ${sentBack.bar} Spotlight allows.`
        : null,
    discordance: discordanceSaid(
      Math.round(warning.discordance * warning.pairedTasks),
      warning.pairedTasks,
      warning.maxDiscordance,
    ),
  };
  const oneSided = oneSidedReading(warning);

  return [
    ...shortfallsFirst(shortfalls).flatMap((each) => figures[each] ?? []),
    ...(oneSided === null ? [] : [`${capitalized(oneSided)}.`]),
  ];
};

const replayOffLive = (warning: SearchWarning | null | undefined): string => {
  if (warning?.kind !== 'replay-off-live' || warning.shortfalls.length === 0) {
    return advised('replay-off-live');
  }

  const [said] = SKIP_ADVICE['replay-off-live'];
  return `${said} ${offLiveFigures(warning).join(' ')} ${offLiveFixes(warning.shortfalls)}, then start a calibration again.`;
};

const replayUncalibrated = (
  warning: SearchWarning | null | undefined,
): string => {
  if (warning?.kind !== 'replay-uncalibrated') {
    return advised('replay-uncalibrated');
  }

  const [said] = SKIP_ADVICE['replay-uncalibrated'];
  const lack = uncalibratedCauseOf(warning, warning);

  if (lack === 'sent-back') {
    return `${NEEDS_SENT_BACK} ${sentBackNeeded(warning.sentBackTasks, warning.minSideTasks)}`;
  }

  if (lack === 'sides') {
    const then = warning.measured
      ? 'then start a calibration of the station'
      : 'once enough are, the next search calibrates the station by itself';

    return `Spotlight cannot tell whether replays of the live config agree with what people decided on its first runs: ${tooFewSides(sidesOf(warning))}. ${MORE_DECIDED}; ${then}.`;
  }
  if (lack === 'reading-sides') {
    return `Spotlight cannot tell whether replays of the live config agree with what people decided on its first runs: the last calibration read too few first runs on either side, and the replay set now has ${warning.uncorrectedTasks} people accepted as they were and ${warning.sentBackTasks} they sent back or corrected. Calibrate the station.`;
  }
  if (lack === 'paired') {
    return `${said} A replay of the live config scored ${warning.pairedTasks} tasks twice; Spotlight needs at least ${warning.minTasks}. Please ${START_CALIBRATION}.`;
  }

  const grow = capitalized(
    moreMergedOrAcceptedTasks(warning.tasks, warning.minTasks),
  );
  const then = warning.measured
    ? `${grow}, then start a calibration of the station: the last one replayed ${warning.pairedTasks} tasks twice.`
    : `${grow}. Once the replay set has ${warning.minTasks}, the next search calibrates the station by itself.`;

  return `${said} The replay set has ${warning.tasks} tasks; Spotlight needs at least ${warning.minTasks} replayed twice. ${then}`;
};

const sidesOf = (
  warning: Extract<SearchWarning, { readonly kind: 'replay-uncalibrated' }>,
): SideCounts => ({
  tasks: warning.tasks,
  uncorrected: warning.uncorrectedTasks,
  sentBack: warning.sentBackTasks,
  minTasks: warning.minTasks,
  minSideTasks: warning.minSideTasks,
});

const capitalized = (text: string): string =>
  `${text.charAt(0).toUpperCase()}${text.slice(1)}`;

const setTooSmall = (split: SplitTasks | null | undefined): string => {
  if (!split) {
    return `${REASONS['set-too-small']} Merge or accept more tasks at this station.`;
  }

  const { tasks, outsidePattern } = split;
  const which = outsidePattern ? ' outside the pattern’s own' : '';

  return `The station’s replay set has ${tasks} ${tasks === 1 ? 'task' : 'tasks'}${which} to measure a change on; Spotlight needs at least ${FEWEST_SEARCH_TASKS}. ${capitalized(moreMergedOrAcceptedTasks(tasks, FEWEST_SEARCH_TASKS))}. Once the set has ${FEWEST_SEARCH_TASKS}, searches can start again.`;
};

const money = (amount: {
  readonly amount: number;
  readonly currency: string;
}) => `${amount.amount.toFixed(2)} ${amount.currency}`;

const pricedText = (perRun: Money, from: PricedFrom): string =>
  from === 'replay'
    ? `A run of the live config cost about ${money(perRun)} when it was last replayed.`
    : `A run of the live config cost about ${money(perRun)} live; it has not been replayed yet.`;

// A search's and a calibration's ceiling pay for runs and judging them (R10-21); judging is said to be unpriced rather than left out.
const judgingPart = (judging: Money | null): string =>
  judging ? `, ${money(judging)} of it for judging` : '';

const judgingUnpriced = (judging: Money | null): string =>
  judging ? '' : ' Judging isn’t priced yet.';

const awaitedText = (live: LiveRunsAwaited): string => {
  const ran =
    live.runs === 0
      ? 'no live runs have finished yet'
      : `only ${runsOf(live.runs)} ${live.runs === 1 ? 'has' : 'have'} finished so far`;

  return `The station’s live configuration changed and ${ran}. Spotlight needs ${live.needed} completed runs with this configuration to estimate replay costs before calibration.`;
};

const awaitingLiveRuns = (live: LiveRunsAwaited | null | undefined): string =>
  live
    ? `${awaitedText(live)} Once they have ended, the next search calibrates the station by itself.`
    : REASONS['awaiting-live-runs'];

const tasksOf = (count: number): string =>
  `${count} ${count === 1 ? 'task' : 'tasks'}`;

const controlUnderpowered = (
  control: ControlShortfall | null | undefined,
): string => {
  const [said, fix] = SKIP_ADVICE['control-underpowered'];

  return control
    ? `The replay set has ${tasksOf(control.tasks)}${control.outsidePattern ? ' outside the pattern' : ''}; bounding how much a candidate could lose within the line's margin of ${percent(control.margin)} needs ${control.needed}, at the live config's A/A discordance of ${percent(control.discordance)} (gate (b)). ${fix}`
    : `${said} ${fix}`;
};

const stepsOf = (shortfall: SearchShortfall): string[] => [
  ...(shortfall.calibratedTasks === null
    ? []
    : [
        `first calibrates the station, which replays at least ${tasksOf(shortfall.calibratedTasks)} twice`,
      ]),
  ...(shortfall.patternTasks > 0
    ? [`replays the pattern’s ${tasksOf(shortfall.patternTasks)} twice each`]
    : []),
  ...(shortfall.comparedTasks > 0
    ? [
        `compares the change with the live config on at least ${shortfall.comparedTasks} searched tasks`,
      ]
    : []),
];

const joined = (steps: readonly string[]): string =>
  steps.length <= 1
    ? steps.join('')
    : `${steps.slice(0, -1).join(', ')} and ${steps[steps.length - 1]}`;

// The setting that caps a month: a written canary month its own, otherwise the line's monthly_ceiling.
const settingOf = (month: MonthRoom): string =>
  month.pool === 'canary' && month.canaryMonth !== 'sized'
    ? 'canary_monthly_ceiling'
    : 'monthly_ceiling';

// A search ceiling raised to what the search needs must still fit what is left of the line's month: the month admits a search by its ceiling, as fitsMonth does.
const monthAfterRaise = (
  needed: Money,
  month: MonthRoom | undefined,
): string => {
  if (!month) {
    return '';
  }

  const least = month.committed.plus(needed);

  if (least.isWithin(month.ceiling)) {
    return '';
  }

  const setting = settingOf(month);

  return ` This month the line committed ${money(month.committed)} of its ${money(month.ceiling)} ${setting}, so raise ${setting} to at least ${money(least)} too.`;
};

const beyondMost = (needed: Money): string =>
  needed.amount > MAX_CEILING
    ? ` A search ceiling goes up to ${MAX_CEILING.toLocaleString('en-US')} ${needed.currency}, so lower the iterations or the candidates per iteration too.`
    : '';

const ceilingTooLow = (
  shortfall: SearchShortfall | null | undefined,
  month: MonthRoom | undefined,
) => {
  if (!shortfall) {
    return advised('ceiling-too-low');
  }

  const [, asked] = SKIP_ADVICE['ceiling-too-low'];
  const priced = pricedText(shortfall.perRun, shortfall.pricedFrom);
  const steps = stepsOf(shortfall);
  const needs = `The search ${joined(steps)}; ${steps.length > 1 ? 'all of it needs' : 'that needs'} a search ceiling of about ${money(shortfall.needed)}`;

  return `${priced} ${needs}${judgingPart(shortfall.judging)}; the ceiling is ${money(shortfall.ceiling)}.${judgingUnpriced(shortfall.judging)} ${asked}${beyondMost(shortfall.needed)}${monthAfterRaise(shortfall.needed, month)}`;
};

// Why a calibration started by hand does not start: its set has no runs yet.
export const CALIBRATION_HAS_NO_RUNS =
  'The station’s replay set has no runs yet.';

// Why a calibration started by hand does not start: a search of the station is running.
export const CALIBRATION_SEARCHING =
  'The running search measures the calibration with its own replay of the live config.';

// Why a calibration started by hand could only end uncalibrated.
export const calibrationStartRefusal = (
  refusal: Extract<
    CalibrationStart,
    {
      readonly outcome:
        | 'too-few-tasks'
        | 'too-few-sent-back'
        | 'ceiling-too-low'
        | 'over-month'
        | 'awaiting-live-runs';
    }
  >,
): string => {
  switch (refusal.outcome) {
    case 'too-few-sent-back':
      return `${NEEDS_SENT_BACK} ${sentBackNeeded(refusal.sentBack, refusal.minSideTasks)}`;
    case 'too-few-tasks':
      return refusal.tasks >= refusal.minTasks
        ? `${capitalized(tooFewSides({ ...refusal }))}. ${MORE_DECIDED}, then start the calibration again.`
        : `The station’s replay set has ${refusal.tasks} tasks; a calibration needs at least ${refusal.minTasks} replayed twice. ${capitalized(moreMergedOrAcceptedTasks(refusal.tasks, refusal.minTasks))}. Once the replay set has ${refusal.minTasks}, the next search calibrates the station by itself.`;
    case 'awaiting-live-runs':
      return `${awaitedText(refusal)} Restart calibration when those runs finish.`;
    case 'ceiling-too-low':
      return refusal.raise
        ? `A calibration needs about ${money(refusal.needed)}, over the ${money(refusal.ceiling)} replay_check ceiling.`
        : `${pricedText(refusal.perRun, refusal.pricedFrom)} A calibration replays the set’s ${refusal.tasks} tasks twice and judges each run twice, which needs about ${money(refusal.needed)} with room for dearer runs${judgingPart(refusal.judging)}; the ceiling of the replay_check of the line is ${money(refusal.ceiling)}. Please raise it in Terraform.${judgingUnpriced(refusal.judging)}`;
    case 'over-month':
      if (refusal.awaitsVerdicts) {
        return `Judging a calibration needs about ${money(refusal.needed)}, more than the ${money(refusal.left)} left of the line’s search month while it keeps room for judging replays a second time. ${ROOM_RETURNS} Please start the calibration again then.`;
      }

      return `Judging a calibration needs about ${money(refusal.needed)}, more than the ${money(refusal.left)} left of the line’s monthly_ceiling this month; raise monthly_ceiling or wait for the next month.`;
  }
};

// The seed's share pays for its runs; judging them takes its own part of the same search ceiling.
const judgingAlso = (judging: Money | null): string =>
  judging
    ? ` Judging them takes about ${money(judging)} more of that ceiling.`
    : ' Judging isn’t priced yet.';

const patternCeiling = (cost: PatternCost): string =>
  cost.searchCeiling && cost.searchCeilingNow
    ? `Raise the search ceiling of the station or the line in Terraform${cost.searchCeiling.amount > MAX_CEILING ? '' : ` to about ${money(cost.searchCeiling)}`}; it is ${money(cost.searchCeilingNow)}.${beyondMost(cost.searchCeiling)}`
    : 'Raise the search ceiling of the station or the line in Terraform.';

const patternUnaffordable = (cost: PatternCost | undefined): string =>
  cost
    ? `A search first replays the pattern’s ${cost.tasks} tasks twice each, ${runsOf(cost.runs)}, to tell whether the live config shows it. At about ${money(cost.perRun)} a run that needs about ${money(cost.needed)}, more than the seed’s share of the search ceiling, ${money(cost.ceiling)}.${judgingAlso(cost.judging)} ${patternCeiling(cost)}`
    : 'The search ceiling does not cover replaying the pattern’s tasks twice each. Raise the search ceiling of the station or the line in Terraform.';

const HOLDERS: Readonly<Record<SetHolder['kind'], string>> = {
  search: 'search',
  replay: 'replay',
  check: 'the replay check',
};

const replaySetInUse = (holder: SetHolder | null | undefined): string => {
  const by = holder ? ` by ${HOLDERS[holder.kind]} ${holder.id.value}` : '';
  const who = holder ? `the ${holder.kind}` : 'its holder';

  return `The replay set of the station is still in use${by}, so it cannot take in the pattern’s tasks yet. Once ${who} lets go of the set, a line that searches by itself asks for the search again; otherwise, file the pattern again then.`;
};

const sourceDrifted = (drift: SourceDriftDetail | undefined): string => {
  const [said, asked] = SKIP_ADVICE['source-drifted'];

  if (!drift) {
    return `${said} ${asked}`;
  }

  const where = `${drift.path} on the default branch of ${drift.repository}`;

  // The reason says what to do about it.
  if (drift.kind === 'unwritable') {
    return `Spotlight can’t apply the change as tested, because it can’t edit the station in ${where}: ${/[.!?]$/.test(drift.reason) ? drift.reason : `${drift.reason}.`}`;
  }

  return `${said} In ${where}, ${drift.fields.map((each) => `\`${each}\``).join(', ')} ${drift.fields.length === 1 ? 'differs' : 'differ'} from the live config. ${asked}`;
};

const monthlyCeiling = (
  room: MonthRoom | undefined,
  nextMonthStart: Date,
  scheduledKeeps: Money | null,
): string => {
  const until = day(nextMonthStart);

  if (!room) {
    return `The searches of the line reached their monthly ceiling until ${until}.`;
  }

  const { planned } = room;
  const setting = settingOf(room);
  const spenders =
    room.pool === 'canary'
      ? "the line's canary proposals and canaries"
      : "the line's searches";
  const verb =
    room.sizedFrom && setting === 'monthly_ceiling' ? 'set' : 'raise';

  // No month's reset helps a search whose smallest plan is more than the whole month (R11-P3-31).
  if (!planned.isWithin(room.ceiling)) {
    return `No month at ${money(room.ceiling)} ${setting} holds this search's smallest plan of ${money(planned)}; ${verb} ${setting} to at least ${money(planned)}.`;
  }

  if (room.awaitsVerdicts) {
    return `This search needs ${money(planned)}, but the month has ${money(room.committed.leftUnder(room.ceiling))} of ${money(room.ceiling)} left while it keeps room for judging replays a second time. ${ROOM_RETURNS} Please ask for the search again then.`;
  }

  const left = room.committed.leftUnder(room.ceiling);
  const said = `This search needs ${money(planned)}, but ${spenders} have ${money(left)} of ${money(room.ceiling)} ${setting} left until ${until}`;
  const raised = `${verb} ${setting} to at least ${money(room.committed.plus(planned))}`;

  return scheduledKeeps?.sameCurrencyAs(left) === true &&
    room.pool === 'search' &&
    scheduledKeeps
      .leftUnder(room.committed)
      .plus(planned)
      .isWithin(room.ceiling)
    ? `${said}. The scheduled search of the station goes on and holds up to ${money(scheduledKeeps)} of it until it ends: ask for this again then, or ${raised}.`
    : `${said}; ${raised}.`;
};

const REASONS: Readonly<
  Record<
    Exclude<
      StationChangeRefusal,
      | 'monthly-ceiling'
      | 'judge-unstable'
      | 'replay-off-live'
      | 'replay-uncalibrated'
      | 'pattern-unaffordable'
      | 'replay-set-in-use'
      | 'source-drifted'
      | 'noisy'
      | 'control-underpowered'
    >,
    string
  >
> = {
  'awaiting-live-runs':
    'The live config of the station changed and has too few runs of its own yet. Runs of an earlier config do not tell what replaying this one costs, so the next search calibrates the station once more of its own have ended.',
  'station-gone': 'The station is no longer on the line.',
  'may-not-spend':
    'Only members of the team and workspace admins can start or join a test or search of its stations.',
  'pattern-parts-removed':
    'The live config no longer has the unused parts this pattern names, so there is nothing left to remove.',
  'pattern-tasks-unreplayable':
    'None of the pattern’s tasks has a run Spotlight can replay: a finished run at the station whose change the team accepted. A replay cannot tell whether the pattern recurs on its tasks.',
  'pattern-tasks-without-room':
    'The station’s replay set has no room for the pattern’s tasks right now.',
  'not-replayable': 'The station has no live config that Spotlight can replay.',
  'search-off': 'Search is off for the station in the Terraform of the line.',
  'no-replay-set':
    'The station has no replay set yet. Spotlight keeps one when the station has enough finished runs.',
  'result-pending':
    'The last search of the station has not given its result yet.',
  'search-running':
    'A search of the station is running and takes no more candidates.',
  'request-limit': 'The station took the most requested tests for today.',
  'pull-request-open':
    'A config pull request for the station is open. A person must merge or close it first.',
  'no-agent': advised('no-agent'),
  'set-too-small': `The station’s replay set has too few tasks to measure a change. Spotlight needs at least ${FEWEST_SEARCH_TASKS}.`,
  'no-fresh-held-out':
    'Too few tasks of the replay set can be held out: never those an earlier gate for the pattern used, nor its own unless it is on nearly every task.',
  'ceiling-too-low': advised('ceiling-too-low'),
  'flaky-checks': advised('flaky-checks'),
  calibrating:
    'A replay of the live config is measuring whether replays at this station track how its runs went live. Spotlight searches once it ends.',
  'no-headroom':
    'The live config already does about as well as the best past runs on the replay set. A change cannot show a gain.',
};

const requestLimit = (limit: RequestLimit | undefined): string =>
  limit
    ? `${REASONS['request-limit']} Maximum requests a day: ${limit.perDay}. The count resets at ${time(limit.resetsAt)}. To allow more, set requests_per_day in the search block of the station or of the line in Terraform.`
    : REASONS['request-limit'];

const NEEDS_OWN_SEARCH =
  'The station is running another search. A fix for a pattern needs a search of its own: ask for it again once that one ends.';

const KEPT_CHANGING =
  'The station changed while the search was starting, so it did not start. Please ask for it again.';

const revertOpen = (revert: PendingRevert): string =>
  `Spotlight proposes reverting the change that made the station worse${revert.url === null ? '' : ` in ${revert.url}`}; a person must merge or close it first.`;

// A search still needed after a person closed the revert points back to it (R11-P3-45).
const orReopened = (
  said: string,
  revert: PendingRevert | null | undefined,
): string =>
  revert && !revert.open && revert.url !== null
    ? `${said.replace(/\.$/, '')}; or reopen and merge the revert in ${revert.url}, so the next search starts from the config before the change.`
    : said;

export const stationChangeRefusalReason = (
  refusal: StationChangeRefusal,
  nextMonthStart: Date,
  detail: RefusalDetail = NO_DETAIL,
): string => {
  if (refusal === 'monthly-ceiling') {
    return orReopened(
      monthlyCeiling(
        detail.month,
        nextMonthStart,
        detail.scheduledKeeps ?? null,
      ),
      detail.revert,
    );
  }
  if (refusal === 'pull-request-open' && detail.revert?.open === true) {
    return revertOpen(detail.revert);
  }

  if (refusal === 'search-running' && detail.needsOwnSearch === true) {
    return NEEDS_OWN_SEARCH;
  }
  if (refusal === 'search-running' && detail.keptChanging === true) {
    return KEPT_CHANGING;
  }
  if (refusal === 'request-limit') {
    return requestLimit(detail.requestLimit);
  }
  if (refusal === 'ceiling-too-low') {
    return ceilingTooLow(detail.shortfall, detail.month);
  }
  if (refusal === 'replay-off-live') {
    return replayOffLive(detail.warning);
  }
  if (refusal === 'pattern-unaffordable') {
    return patternUnaffordable(detail.patternCost);
  }
  if (refusal === 'source-drifted') {
    return sourceDrifted(detail.drift);
  }
  if (refusal === 'replay-set-in-use') {
    return replaySetInUse(detail.holder);
  }
  if (refusal === 'replay-uncalibrated') {
    return replayUncalibrated(detail.warning);
  }
  if (refusal === 'noisy') {
    return noisyReason(
      detail.warning?.kind === 'noisy' ? detail.warning : null,
    );
  }
  if (refusal === 'set-too-small') {
    return setTooSmall(detail.setTasks);
  }
  if (refusal === 'awaiting-live-runs') {
    return awaitingLiveRuns(detail.liveRuns);
  }
  if (refusal === 'control-underpowered') {
    return controlUnderpowered(detail.control);
  }

  return refusal === 'judge-unstable'
    ? judgeUnstable(detail)
    : REASONS[refusal];
};
