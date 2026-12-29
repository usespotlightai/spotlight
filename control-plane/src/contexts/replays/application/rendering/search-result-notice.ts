import { CONFIRMED_AFTER_MERGE } from '@replays/application/rendering/after-merge.text';
import { calibrationLackText } from '@replays/application/rendering/calibration-lack.text';
import { proofLinesOf } from '@replays/application/rendering/candidate-proof.text';
import type { NoticeWords } from '@replays/application/rendering/reflection-notice';
import { reasonPointOf } from '@replays/application/rendering/shown-reason.text';
import {
  judgeUnstableAdvice,
  SKIP_ADVICE,
} from '@replays/application/rendering/skip-advice';
import { CHECK_SKIPS } from '@replays/application/rendering/task-rows';
import { BLOCKED_FOR_MS } from '@replays/domain/aggregates/config-pull-request.aggregate';
import type { SkipDetail } from '@replays/domain/events/station-search-skipped.event';
import { MIN_PAIRED_TASKS } from '@replays/domain/services/gain-estimate';
import type {
  ReplayChecks,
  SkippedChecks,
} from '@replays/domain/services/replay-checks';
import type {
  GateShortfall,
  SearchEndWithoutChange,
} from '@replays/domain/services/search-ask-progress';
import type { CanaryRoute } from '@replays/domain/value-objects/canary-route';
import type {
  CandidateProof,
  SignTally,
} from '@replays/domain/value-objects/candidate-proof';
import { RESULT_LOST } from '@replays/domain/value-objects/check-skip';
import type { ConfigPullRequestCloseReason } from '@replays/domain/value-objects/config-pull-request-state';
import type { Money } from '@replays/domain/value-objects/money.vo';
import type { ReplayEndState } from '@replays/domain/value-objects/replay-state';
import type { SearchPlan } from '@replays/domain/value-objects/search-budget.vo';
import type { SearchObjective } from '@replays/domain/value-objects/search-objective';
import type { SearchPickDecline } from '@replays/domain/value-objects/search-pick';
import type { LastingSkipReason } from '@replays/domain/value-objects/search-skip-reason';
import type {
  SearchCutShort,
  SearchStopReason,
} from '@replays/domain/value-objects/search-stop-reason';
import { SIZED_SEARCH_MONTH } from '@replays/domain/value-objects/sized-search-month';
import { nonEmpty } from '@shared-kernel/domain/non-empty';

const percent = (value: number): number => Math.round(value * 100);

const pointsOf = (gain: number): string =>
  `${gain >= 0 ? '+' : '−'}${Math.abs(percent(gain))} points`;

const stationOf = (name: string | null): string =>
  nonEmpty(name) ? `the ${name} station` : 'a station';

export interface PickedResult {
  readonly objective: SearchObjective;
  readonly stationName: string | null;
  readonly candidateName: string;
  readonly changes: readonly string[];
  readonly heldOutGain: number | null;
  readonly costPerRun: number | null;
  readonly liveCostPerRun: number | null;
  readonly currency: string;
  readonly flags: readonly string[];
  readonly proof: CandidateProof | null;
  // How a change proposed for a canary goes on, when the search could only propose one.
  readonly forCanary: CanaryRoute | null;
  // It goes on that way only because gate (b) had too few held-out tasks to tell (R10-31).
  readonly controlUntold: boolean;
  // The station's replays do not track live work, so only a low-risk change went on (R11-P2-61).
  readonly replaysUntrusted?: boolean;
  // Set when the station is calibrated with a caveat.
  readonly caveat?: string | null;
}

const UNTOLD = 'Not enough held-out tasks to tell whether it lowers success';

const OTHER_COMMIT =
  'The latest commit of its pull request is not the one Spotlight wrote, so no canary runs. Judge the change yourself.';

const UNTRUSTED_CANARY =
  'Replays here can’t be trusted, so Spotlight tries this low-risk change on a small share of live work.';

const UNTRUSTED_PERSON =
  'Replays here can’t be trusted, and no canary can decide this change here, so judge it yourself.';

const forCanaryOf = (
  route: CanaryRoute,
  untold: boolean,
  untrusted: boolean,
): string => {
  if (route.kind === 'person' && route.because === 'other-commit') {
    return OTHER_COMMIT;
  }
  if (untrusted && route.kind !== 'unused-removal') {
    return route.kind === 'canary' ? UNTRUSTED_CANARY : UNTRUSTED_PERSON;
  }

  switch (route.kind) {
    case 'canary':
      return untold
        ? `${UNTOLD}, so it goes to a canary on a share of the station’s live tasks.`
        : 'No replay can prove a fix for the pattern, so it goes to a canary on a share of the station’s live tasks.';
    case 'unused-removal':
      return route.onPass === 'merge'
        ? 'It only removes skills no run used, and no canary could decide at the station’s volume, so Spotlight merges it.'
        : 'It only removes skills no run used, and no canary could decide at the station’s volume, so Spotlight recommends merging it.';
    case 'person':
      return untold
        ? `${UNTOLD}, and no canary can decide it here, so judge the change yourself.`
        : 'No replay can prove a fix for the pattern, and no canary runs at this station, so judge the change yourself.';
  }
};

const changeOf = (picked: PickedResult): string =>
  picked.changes.length > 0
    ? `Candidate ${picked.candidateName} changes ${picked.changes.join(', ')}.`
    : `Candidate ${picked.candidateName} changes the station config.`;

const gainOf = (picked: PickedResult): string =>
  picked.heldOutGain === null
    ? 'Held-out gain: not measured'
    : `Held-out gain: ${pointsOf(picked.heldOutGain)}`;

const costOf = (picked: PickedResult): string =>
  picked.costPerRun === null || picked.liveCostPerRun === null
    ? 'Cost per run: not measured'
    : `Cost per run: ${picked.costPerRun.toFixed(2)} ${picked.currency}, against ${picked.liveCostPerRun.toFixed(2)} ${picked.currency} for the live config`;

const RESULT_OF: Readonly<
  Record<SearchObjective, (picked: PickedResult) => string>
> = {
  success: gainOf,
  cost: costOf,
  pattern: (picked) =>
    `${gainOf(picked)}. It showed the pattern on significantly fewer of its held-out tasks than the live config`,
};

const DECLINES: Readonly<Record<SearchPickDecline, string>> = {
  'no-candidate':
    'No candidate did better than the live config on the searched tasks.',
  'no-held-out-gain':
    'No candidate did better than the live config on the held-out tasks.',
  'not-cheaper': 'No candidate cost less per run than the live config.',
  'cost-unmeasured':
    'Too few searched tasks had a known price for both a candidate and the live config, so it is not known whether a candidate costs less.',
  'over-regression-limit':
    'The best candidate regressed on more tasks than its regression limit allows.',
  'likely-overfit':
    'The best candidate did better on the searched tasks only, not on the held-out tasks.',
  'station-gone': 'The station is no longer on the line.',
  'pull-request-open':
    "A proven fix waits for the station's open config pull request.",
  'rejected-before':
    'A person closed a config pull request with the same config before.',
  inconclusive:
    'No candidate was compared with the live config on enough tasks to tell.',
  'pattern-not-dropped':
    'No candidate showed the pattern on clearly fewer of its tasks than the live config.',
  'success-regressed':
    'The candidate that showed the pattern less often succeeded clearly less often than the live config.',
  'needs-a-person':
    'The best candidate may hide the failure instead of fixing it, so Spotlight leaves it to a person.',
  'pattern-not-proven':
    'No candidate showed the pattern on significantly fewer of its held-out tasks than the live config, by a sign test corrected for the candidates the search tested.',
  'catastrophic-loss':
    'The best candidate lost more success on the control tasks than the line’s catastrophe margin allows.',
  'control-underpowered': `${UNTOLD}.`,
  'live-changed':
    'The live config already has, or changed, what the fix writes.',
  superseded: 'Another search of the station has a newer result.',
  'repick-failed': 'Spotlight could not make the waiting pick again.',
};

export interface FlaggedCandidate {
  readonly name: string;
  readonly flags: readonly string[];
}

const LEFT_TO_A_PERSON =
  'Spotlight opens no config pull request for such a candidate by itself. If it fixes the cause, open its pull request from the pattern in Insights, or make the change to the station config yourself.';

const flaggedOf = (flagged: readonly FlaggedCandidate[]): readonly string[] =>
  flagged.map((each) => `Candidate ${each.name}: ${each.flags.join(' ')}`);

const tasksText = (count: number): string =>
  `${count} ${count === 1 ? 'task' : 'tasks'}`;

const gateShortOf = (short: GateShortfall): string =>
  `Inconclusive: the search waited ${short.days} days for ${tasksText(short.needed)} the pattern showed on after its candidates were found, to prove them on tasks no proposer saw, and only ${short.found} came that it could replay. It is not known whether a candidate fixes the pattern.`;

const inconclusiveOn = (compared: number, cutByCeiling = false): string =>
  cutByCeiling
    ? `Inconclusive: the search ceiling ran out after ${compared} ${compared === 1 ? 'task' : 'tasks'} (needs ${MIN_PAIRED_TASKS}), so raise it to tell.`
    : `Inconclusive: compared on ${compared} ${compared === 1 ? 'task' : 'tasks'} (needs ${MIN_PAIRED_TASKS}), so it is not known whether a candidate does better than the live config.`;

const STOPS: Readonly<Record<SearchCutShort, string>> = {
  'turned-off': 'A person turned off search for the station.',
  requested: 'Someone stopped the search before it ended.',
  superseded:
    'A pattern’s search took the station from this scheduled search, once any calibration it was started for was measured. The next scheduled search runs on the station’s schedule.',
  'station-gone': 'The station is no longer on the line.',
  'seed-failed': 'The replay of the live config failed.',
  'judge-changed': "The team's judge changed, so this search stopped.",
  'pattern-unmeasured':
    'Too few replays of the live config on the pattern’s tasks started or could be scored on its signal, so the search could not tell whether a replay can prove a fix. Spotlight searches again later.',
  'not-replay-provable':
    'The replays of the live config did not show the pattern on its own tasks in at least half of them, so a replay cannot prove a fix for it.',
  'seed-unjudged':
    'No replay of the live config could be judged, so no change could be scored against it. The judge compares each replay with the change people accepted for its task, and none of the replayed tasks had one Spotlight could read.',
  'replay-uncalibrated':
    'Replays of the live config did not track how people accepted its runs live: they succeeded too rarely on those tasks, or two replays of a task disagreed too often, or too few tasks were replayed twice, or accepted without a correction, to tell. Spotlight does not trust replay scores at this station until they do.',
};

export interface TaskScore {
  readonly successRate: number | null;
  readonly tasks: number;
  readonly tasksScored: number;
}

export interface SpentShare {
  readonly spent: number;
  readonly share: number;
}

export interface RequestedResult {
  readonly objective: SearchObjective;
  readonly candidateName: string;
  readonly replayed: ReplayEndState | 'unfinished' | null;
  readonly heldOutGain: number | null;
  readonly searchedGain: number | null;
  readonly searched: TaskScore | null;
  readonly spent: SpentShare | null;
  readonly costPerRun: number | null;
  readonly liveCostPerRun: number | null;
  readonly currency: string;
  // The tasks it and the live config were both scored on, held out once held out.
  readonly compared: number;
}

export interface SearchSummary {
  readonly currency: string;
  readonly ceiling: number;
  readonly spent: number;
  readonly stopReason: SearchStopReason | null;
  readonly candidateFinished: boolean;
  // When the pick was inconclusive, the most tasks a candidate was compared on.
  readonly inconclusiveOn: number | null;
  // When its money ran out before enough tasks were compared.
  readonly cutByCeiling?: boolean;
  // When it was inconclusive because too few new tasks came to gate on.
  readonly gateShort?: GateShortfall | null;
  readonly live: {
    readonly replayed: ReplayEndState | null;
    readonly calibrates: boolean;
    readonly tasks: number;
    readonly repeats: number;
    readonly searched: TaskScore | null;
    readonly spent: SpentShare | null;
  };
  readonly checks: ReplayChecks;
  readonly flagged: readonly FlaggedCandidate[];
  // What the strict gate measured for each candidate it tested.
  readonly proofs: readonly {
    readonly name: string;
    readonly proof: CandidateProof;
  }[];
  // The plan it ran, when the line's search month sized it down from the one its policy asked for (R11-P3-31).
  readonly sized?: {
    readonly ran: SearchPlan;
    readonly from: SearchPlan;
  } | null;
}

const counted = (count: number, one: string, many: string): string =>
  `${count} ${count === 1 ? one : many}`;

const successOn = (score: TaskScore): string => {
  const tasks = counted(score.tasks, 'searched task', 'searched tasks');

  if (score.successRate === null || score.tasksScored === 0) {
    return `none of the ${tasks} scored`;
  }

  const rate = `${percent(score.successRate)}% success`;

  return score.tasksScored < score.tasks
    ? `${rate} on ${score.tasksScored} of ${tasks}`
    : `${rate} on ${tasks}`;
};

const moneyOf = (amount: number, currency: string): string =>
  `${amount.toFixed(2)} ${currency}`;

const ENDED_FIRST: Readonly<Partial<Record<SearchStopReason, string>>> = {
  'ceiling-reached': 'the search reached its ceiling first',
  'iterations-spent': 'the search used all its iterations first',
  stalled: 'the search stalled first',
};

const endedFirst = (summary: SearchSummary): string =>
  (summary.stopReason && ENDED_FIRST[summary.stopReason]) ??
  'the search ended first';

const heldOutResultOf = (result: RequestedResult, gain: number): string =>
  result.objective === 'cost' &&
  result.costPerRun !== null &&
  result.liveCostPerRun !== null
    ? `Candidate ${result.candidateName}, cost per run: ${result.costPerRun.toFixed(2)} ${result.currency}, compared with ${result.liveCostPerRun.toFixed(2)} ${result.currency} for the live config`
    : `Candidate ${result.candidateName}, held-out gain: ${pointsOf(gain)}`;

const soFar = (score: TaskScore | null): string =>
  score && score.tasksScored > 0 ? ` So far: ${successOn(score)}.` : '';

const shareOf = (result: RequestedResult): string =>
  result.spent
    ? ` It spent ${moneyOf(result.spent.spent, result.currency)}, and its share of the ceiling was ${moneyOf(result.spent.share, result.currency)}.`
    : '';

const costUnknown = (result: RequestedResult): boolean =>
  result.objective === 'cost' &&
  (result.costPerRun === null || result.liveCostPerRun === null);

const costUnknownOf = (name: string, score: TaskScore | null): string =>
  `Candidate ${name}${score ? `: ${successOn(score)}` : ''}. Too few searched tasks had a known price for both it and the live config to compare their cost.`;

const notBetter = (name: string, score: TaskScore | null): string =>
  score
    ? `Candidate ${name}: ${successOn(score)}. It did not beat the live config there.`
    : `Candidate ${name} did not beat the live config on the searched tasks.`;

const inconclusiveResult = (result: RequestedResult): string =>
  `Candidate ${result.candidateName}: inconclusive: compared on ${result.compared} ${result.compared === 1 ? 'task' : 'tasks'} (needs ${MIN_PAIRED_TASKS}).${shareOf(result)}`;

const requestedResultOf =
  (summary: SearchSummary) =>
  (result: RequestedResult): string => {
    const name = result.candidateName;

    if (
      (result.replayed === 'finished' ||
        result.replayed === 'ceiling-reached') &&
      result.compared < MIN_PAIRED_TASKS
    ) {
      return inconclusiveResult(result);
    }

    switch (result.replayed) {
      case null:
        return `Spotlight did not replay ${name}: ${endedFirst(summary)}.`;
      case 'unfinished':
        return `Spotlight did not finish the replay of ${name}: ${endedFirst(summary)}.${soFar(result.searched)}`;
      case 'ceiling-reached':
        return `The replay of ${name} stopped at the search ceiling${result.searched ? `: ${successOn(result.searched)}` : ''}.${shareOf(result)}`;
      case 'stopped':
      case 'deleted':
        return `The replay of ${name} failed.`;
      case 'finished':
        return result.heldOutGain !== null
          ? heldOutResultOf(result, result.heldOutGain)
          : `${costUnknown(result) ? costUnknownOf(name, result.searched) : notBetter(name, result.searched)} Searched gain: ${result.searchedGain === null ? 'not measured' : pointsOf(result.searchedGain)}`;
    }
  };

const declineOf = (
  reason: SearchPickDecline,
  summary: SearchSummary,
): string => {
  if (reason === 'inconclusive' && summary.gateShort) {
    return gateShortOf(summary.gateShort);
  }
  if (reason === 'inconclusive' && summary.inconclusiveOn !== null) {
    return inconclusiveOn(
      summary.inconclusiveOn,
      summary.cutByCeiling ?? false,
    );
  }

  return reason === 'no-candidate' && !summary.candidateFinished
    ? 'No candidate finished its replay of the searched tasks.'
    : DECLINES[reason];
};

const liveOf = (summary: SearchSummary): readonly string[] =>
  summary.live.searched
    ? [`Live config: ${successOn(summary.live.searched)}.`]
    : [];

const runsOf = (skipped: readonly SkippedChecks[]): number =>
  skipped.reduce((sum, each) => sum + each.runs, 0);

const skipsOf = (skipped: readonly SkippedChecks[]): string =>
  skipped.length === 1
    ? CHECK_SKIPS[skipped[0].skip]
    : skipped
        .map((each) => `${CHECK_SKIPS[each.skip]} in ${each.runs}`)
        .join(', ');

const checksOf = (summary: SearchSummary): readonly string[] => {
  const { ran, skipped } = summary.checks;
  const notRun = skipped.filter((each) => each.skip !== RESULT_LOST);
  const lost = runsOf(skipped) - runsOf(notRun);
  const all = counted(ran + runsOf(skipped), 'replayed run', 'replayed runs');

  if (runsOf(skipped) === 0) {
    return ran > 0 ? [`Checks ran in ${all}.`] : [];
  }

  return [
    [
      ...(notRun.length > 0
        ? [
            `Checks did not run in ${runsOf(notRun)} of ${all}: ${skipsOf(notRun)}.`,
          ]
        : []),
      ...(lost > 0
        ? [`${CHECK_SKIPS[RESULT_LOST]} in ${lost} of ${all}.`]
        : []),
      lost > 0
        ? 'A run without a check result counts only when the judge fails it.'
        : 'A run without checks counts only when the judge fails it.',
    ].join(' '),
  ];
};

const liveReplayOf = (summary: SearchSummary): string => {
  const { live } = summary;
  const tasks = counted(live.tasks, 'task', 'tasks');
  const replayed =
    live.repeats > 1 ? `${tasks} ${live.repeats} times each` : tasks;
  const stopped = live.replayed === 'ceiling-reached';

  if (live.calibrates) {
    return `Calibration of the live config replayed ${replayed}${stopped ? ' and stopped at the search ceiling' : ''}.`;
  }

  return stopped
    ? 'The replay of the live config stopped at the search ceiling.'
    : `The live config replayed ${replayed}.`;
};

const liveSpentOf = (summary: SearchSummary): string => {
  const { live, currency } = summary;
  const spent = live.spent
    ? ` It spent ${moneyOf(live.spent.spent, currency)}, and its share of the ${moneyOf(summary.ceiling, currency)} search ceiling was ${moneyOf(live.spent.share, currency)}.`
    : '';

  return `${liveReplayOf(summary)}${spent}`;
};

const ceilingOf = (
  summary: SearchSummary,
  results: readonly RequestedResult[],
): readonly string[] => {
  const liveStopped = summary.live.replayed === 'ceiling-reached';
  const searchStopped =
    !liveStopped && summary.stopReason === 'ceiling-reached';

  if (
    !liveStopped &&
    !searchStopped &&
    !results.some((each) => each.replayed === 'ceiling-reached')
  ) {
    return [];
  }

  return [
    liveSpentOf(summary),
    ...(searchStopped
      ? [
          `The search spent ${moneyOf(summary.spent, summary.currency)} of its ${moneyOf(summary.ceiling, summary.currency)} ceiling, and another iteration did not fit.`,
        ]
      : []),
  ];
};

const planOf = (plan: SearchPlan): string =>
  `${counted(plan.iterations, 'iteration', 'iterations')} of ${counted(plan.perIteration, 'candidate', 'candidates')}`;

const sizedOf = (summary: SearchSummary): readonly string[] =>
  summary.sized
    ? [
        `To fit the line's search month, it ran ${planOf(summary.sized.ran)}, not the ${planOf(summary.sized.from)} its policy asks for.`,
      ]
    : [];

const resultsOf = (
  summary: SearchSummary,
  results: readonly RequestedResult[],
): readonly string[] => [
  ...liveOf(summary),
  ...results.map(requestedResultOf(summary)),
  ...checksOf(summary),
  ...ceilingOf(summary, results),
  ...sizedOf(summary),
];

const BLOCKED_DAYS = BLOCKED_FOR_MS / (24 * 60 * 60_000);

export const RETRIED_WHILE_BLOCKED = `It tries again when the line is applied or a pull request merges into the repository, and every hour, for up to ${BLOCKED_DAYS} days.`;

const BLOCKED_PICK_KEPT = `Spotlight keeps the pick and opens its config pull request once the station's file in the repository lets it. ${RETRIED_WHILE_BLOCKED}`;

export const SearchResultWording = {
  // Why the team may open the best candidate a search left to a person.
  leftToAPerson(name: string, gate: SignTally | null): string {
    return gate === null
      ? `Its best candidate, ${name}, passed every other check but may hide the failure.`
      : `Its best candidate, ${name}, showed the pattern less often on ${tasksText(gate.wins)}, more often on ${gate.losses}, but may hide the failure.`;
  },

  // A pattern search that waits for new tasks to prove its candidates on.
  waitingForGateTasks(missing: number, needed: number, until: Date): string {
    return `Waiting for ${missing} more failing ${missing === 1 ? 'run' : 'runs'}: its candidates are proven on ${tasksText(needed)} the pattern shows on after they were found, which no proposer saw. It waits until ${until.toISOString().slice(0, 10)}, and spends nothing meanwhile.`;
  },

  opened(picked: PickedResult): NoticeWords {
    return {
      headline: `Spotlight opened a config pull request for ${stationOf(picked.stationName)}`,
      points: [
        changeOf(picked),
        picked.forCanary
          ? forCanaryOf(
              picked.forCanary,
              picked.controlUntold,
              picked.replaysUntrusted === true,
            )
          : RESULT_OF[picked.objective](picked),
        ...(picked.proof ? proofLinesOf(picked.proof) : []),
        ...(picked.objective === 'pattern' && !picked.forCanary
          ? [CONFIRMED_AFTER_MERGE]
          : []),
        ...(nonEmpty(picked.caveat) ? [picked.caveat] : []),
        ...picked.flags,
      ],
    };
  },

  // reason: null when it is not one a person may read.
  failed(picked: PickedResult, reason: string | null): NoticeWords {
    return {
      headline: `Couldn’t open the configuration pull request for ${stationOf(picked.stationName)}`,
      points: [changeOf(picked), reasonPointOf(reason)],
    };
  },

  blocked(picked: PickedResult, reason: string): NoticeWords {
    return {
      headline: `Waiting for the configuration file before opening a pull request for ${stationOf(picked.stationName)}`,
      points: [changeOf(picked), BLOCKED_PICK_KEPT, reasonPointOf(reason)],
    };
  },

  // Why the proven fix of a search has no config pull request yet: another one is open at the station (R11-P1-104).
  waitingForPullRequest(number: number | null): string {
    return number === null
      ? "A proven fix waits for the station's open config pull request to merge or close."
      : `A proven fix waits for config pull request #${number} to merge or close.`;
  },

  // In one short sentence, for the pattern that waits on it: the file in the repository stops the pick's edit. The search's own result says why.
  fixBlocked(): string {
    return "The fix waits for the station's file in the repository.";
  },

  // Why the pick of a search has no config pull request yet: the file in the repository stops its edit.
  pullRequestBlocked(reason: string | null): string {
    return `${BLOCKED_PICK_KEPT}${reason === null ? '' : ` Reason: ${reason}`}`;
  },

  declined(
    stationName: string | null,
    reason: SearchPickDecline,
    results: readonly RequestedResult[],
    summary: SearchSummary,
  ): NoticeWords {
    return {
      headline: `Spotlight did not open a config pull request for ${stationOf(stationName)}`,
      points: [
        declineOf(reason, summary),
        ...(reason === 'needs-a-person' ? flaggedOf(summary.flagged) : []),
        ...summary.proofs.map(
          (each) =>
            `Candidate ${each.name}: ${proofLinesOf(each.proof).join(' ')}`,
        ),
        ...resultsOf(summary, results),
      ],
    };
  },

  needsAPerson(
    stationName: string | null,
    flagged: readonly FlaggedCandidate[],
  ): NoticeWords {
    return {
      headline: `Review the proposed configuration for ${stationOf(stationName)}`,
      points: [...flaggedOf(flagged), LEFT_TO_A_PERSON],
    };
  },

  pickedOther(
    stationName: string | null,
    pickedName: string,
    results: readonly RequestedResult[],
    summary: SearchSummary,
  ): NoticeWords {
    return {
      headline: `Spotlight opened a config pull request for another candidate of ${stationOf(stationName)}`,
      points: [
        `Candidate ${pickedName} became the config pull request.`,
        ...resultsOf(summary, results),
      ],
    };
  },

  stopped(
    stationName: string | null,
    reason: SearchCutShort,
    results: readonly RequestedResult[],
    summary: SearchSummary,
  ): NoticeWords {
    return {
      headline: `Search stopped before producing a result for ${stationOf(stationName)}`,
      points: [STOPS[reason], ...resultsOf(summary, results)],
    };
  },

  // One sentence that says why the search proposed no config change for the asked candidate.
  endedWithoutChange(end: SearchEndWithoutChange): string {
    if (end.kind === 'stopped') {
      return end.reason === 'replay-uncalibrated' && end.calibrationLack
        ? calibrationLackText(end.calibrationLack)
        : STOPS[end.reason];
    }
    if (end.kind === 'unanswered') {
      return 'The search agent proposed no change to the config after it was asked, so Spotlight replayed nothing for it.';
    }
    if (end.kind === 'unwritable') {
      return `Spotlight can't write what the search agent proposed into the station's file, so it replayed nothing for it. ${end.reason}`;
    }

    const first = end.stopReason ? ENDED_FIRST[end.stopReason] : undefined;

    if (end.kind === 'unbriefed') {
      return `The search agent never took it up: ${first ?? 'the search ended first'}.`;
    }
    if (end.kind === 'inconclusive') {
      return end.gateShort
        ? gateShortOf(end.gateShort)
        : inconclusiveOn(end.compared, end.cutByCeiling ?? false);
    }

    return !end.replayed && first !== undefined
      ? `Spotlight did not replay the candidate: ${first}.`
      : DECLINES[end.reason];
  },

  // Why the config pull request of a search's pick ended without a merge: a person or Spotlight closed it, or Spotlight could not open it.
  pullRequestEnded(
    url: string | null,
    end: ConfigPullRequestCloseReason | { readonly failure: string },
  ): string {
    const named =
      url === null
        ? 'the config pull request'
        : `the config pull request ${url}`;

    if (typeof end === 'object') {
      return `Spotlight could not open ${named}: ${end.failure}`;
    }

    switch (end) {
      case 'stale':
        return `The config of the station changed while ${named} was open, so Spotlight closed it.`;
      case 'canary-failed':
        return `The canary of ${named} did worse than the live config on the station's own tasks, so Spotlight closed it.`;
      case 'by-person':
        return `A person closed ${named} without merging it.`;
    }
  },

  stalled(stationName: string | null, fixes: readonly string[]): NoticeWords {
    return {
      headline: `Issues outside the configuration blocked the search for ${stationOf(stationName)}`,
      points: fixes,
    };
  },

  skipped(
    stationName: string | null,
    reason: LastingSkipReason,
    detail: SkipDetail | null = null,
  ): NoticeWords {
    const warning = detail?.warning;

    return {
      headline: `Spotlight cannot search ${stationOf(stationName)}`,
      points:
        reason === 'judge-unstable'
          ? judgeUnstableAdvice(
              warning?.kind === 'judge-unstable' ? warning : null,
              detail?.claimFlips ?? [],
            )
          : SKIP_ADVICE[reason],
    };
  },

  monthNearlySpent(month: {
    readonly committed: Money;
    readonly ceiling: Money;
    readonly sizedFrom: Money | null;
    readonly nextMonth: Date;
  }): NoticeWords {
    const { share, overDays } = SIZED_SEARCH_MONTH;
    const money = (of: Money) => moneyOf(of.amount, of.currency);

    return {
      headline: `The searches of the line committed ${Math.round((month.committed.amount / month.ceiling.amount) * 100)}% of this month's search ceiling`,
      points: [
        `They committed ${money(month.committed)} of ${money(month.ceiling)}, counting running searches at their ceilings and what judging their runs cost.`,
        month.sizedFrom
          ? `Spotlight sized the ceiling at ${Math.round(share * 100)}% of the ${money(month.sizedFrom)} the line's task runs cost over the last ${overDays} days. To allow more, set monthly_ceiling in the search block of the line in Terraform.`
          : 'To allow more, raise monthly_ceiling in the search block of the line in Terraform.',
        `Once a search no longer fits, Spotlight searches again from ${month.nextMonth.toISOString().slice(0, 10)}. Changes proposed for a canary spend from the line's canary month instead.`,
      ],
    };
  },
};
