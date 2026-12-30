import type {
  CostFlowLinkResponseDto,
  CostFlowNodeResponseDto,
  CostSliceResponseDto,
  InsightsCostResponseDto,
  InsightsFlowResponseDto,
  InsightsOverviewResponseDto,
  InsightsPeopleResponseDto,
  RunFailureSummaryResponseDto,
  InsightsStationsResponseDto,
  InsightsTraceResponseDto,
  InsightsTracesResponseDto,
  ListInsightsTracesData,
  PurposeSliceResponseDto,
  SignalReadingResponseDto,
  StationCacheUseResponseDto,
  StationReportResponseDto,
  StationWorthImprovingResponseDto,
  TallyCountedResponseDto,
  TallyDeltasResponseDto,
} from '@/lib/api';
import { nonEmpty } from '@/lib/non-empty';
import { isKeyOf } from '@/lib/one-of';
import { tallyCountOf } from '@/lib/station-insights';
import { world } from '@/mocks/world';
import {
  countsAsFailed,
  type HistoryRun,
  tasksOfTeam,
  timedOut,
} from '@/mocks/world/insights-history';
import {
  type Better,
  cents,
  changeOf,
  DAY_MS,
  dayOf,
  distinct,
  type PeriodName,
  type Span,
  shareOf,
  spanOf,
  spreadOf,
  sumOf,
  type Window,
  weekOf,
  within,
} from '@/mocks/world/insights-measures';
import {
  costPerRunOf,
  mergedIn,
  moneyOf,
  peopleNamed,
  profilesOfTeam,
  pullRequestsClosedIn,
  runsIn,
  spendOf,
  tallyOf,
  unansweredAsks,
  versionChangesOf,
} from '@/mocks/world/insights-tally';
import { PEOPLE } from '@/mocks/world/people';
import { runResolutionOf } from '@/mocks/world/run-labels';
import { tracedTaskOf } from '@/mocks/world/work';

const dayWindow = (day: string): Window => {
  const from = Date.parse(`${day}T00:00:00.000Z`);
  return { from, to: from + DAY_MS };
};

const actionsOf = (run: HistoryRun): number =>
  (run.humanAction ? 1 : 0) +
  run.calls.filter((call) => call.dismissed !== null).length;

const AROUND_TASK_RUNS = [
  { purpose: 'change-review', cost: 0.85, runs: 1.4 },
  { purpose: 'replays', cost: 0.7, runs: 1 },
  { purpose: 'judging', cost: 0.4, runs: 0.9 },
  { purpose: 'searches', cost: 0.01, runs: 0.02 },
] as const;

const purposesOf = (runs: readonly HistoryRun[]): PurposeSliceResponseDto[] => {
  const spend = spendOf(runs);

  if (spend === null) {
    return [];
  }

  const priced = runs.filter((run) => run.cost !== null).length;
  const slices = [
    { purpose: 'task-runs' as const, amount: spend, runs: priced },
    ...AROUND_TASK_RUNS.map((each) => ({
      purpose: each.purpose,
      amount: Math.round(spend * each.cost * 100) / 100,
      runs: Math.round(priced * each.runs),
    })),
  ];
  const total = sumOf(slices.map((each) => each.amount));

  return slices
    .map((each) => ({ ...each, share: shareOf(each.amount, total) }))
    .sort((one, other) => other.amount - one.amount);
};

const paidOf = (purposes: readonly PurposeSliceResponseDto[]): number | null =>
  purposes.length === 0 ? null : sumOf(purposes.map((each) => each.amount));

const headlineOf = (teamId: string, window: Window) => {
  const runs = runsIn(teamId, window);
  const tasks = distinct(runs.map((run) => run.taskId));
  const finished = pullRequestsClosedIn(teamId, window);
  const merged = mergedIn(teamId, window);
  const spend = paidOf(purposesOf(runs));
  const actions = runs.reduce((total, run) => total + actionsOf(run), 0);
  const people = distinct(
    tasksOfTeam(teamId)
      .filter(
        (task) =>
          within(task.openedAt, window) || tasks.some((id) => id === task.id),
      )
      .map((task) => task.openedBy),
  );

  return {
    spend: moneyOf(spend),
    unpriced: runs.filter((run) => run.cost === null).length,
    mixedCurrencies: false,
    runs: runs.length,
    tasks: tasks.length,
    mergedPullRequests: merged.length,
    closedPullRequests: finished.length - merged.length,
    mergeRate: shareOf(merged.length, finished.length),
    costPerMerge:
      spend === null || merged.length === 0
        ? null
        : moneyOf(spend / merged.length),
    taskToMerge: spreadOf(
      merged.map((task) => (task.pullRequest?.closedAt ?? 0) - task.openedAt),
    ),
    actions,
    actionsPerTask: shareOf(actions, tasks.length),
    activePeople: people.length,
    mergedTaskIds: merged.map((task) => task.id),
    peopleIds: people,
  };
};

const SIGNAL_FLOOR = 20;

type SignalRule = {
  readonly signal: SignalReadingResponseDto['signal'];
  readonly share: boolean;
  readonly of: (runs: readonly HistoryRun[]) => number | null;
};

const SIGNALS: readonly SignalRule[] = [
  {
    signal: 'sent-back',
    share: true,
    of: (runs) =>
      shareOf(
        runs.filter((run) => runResolutionOf(run) === 'sent-back').length,
        runs.length,
      ),
  },
  {
    signal: 'run-failures',
    share: true,
    of: (runs) => shareOf(runs.filter(countsAsFailed).length, runs.length),
  },
  { signal: 'cost', share: false, of: costPerRunOf },
];

const worseLine = (value: number | null, share: boolean): number | null =>
  value === null
    ? null
    : share
      ? Math.max(value * 1.25, value + 0.05)
      : value * 1.25;

const signalOf = (
  rule: SignalRule,
  now: readonly HistoryRun[],
  before: readonly HistoryRun[],
  team: readonly HistoryRun[],
): SignalReadingResponseDto | null => {
  const reading = rule.of(now);
  const was = before.length >= SIGNAL_FLOOR ? rule.of(before) : null;
  const all = rule.of(team);
  const lines = [worseLine(was, rule.share), worseLine(all, rule.share)].filter(
    (line): line is number => line !== null,
  );
  if (reading === null || lines.length === 0) {
    return null;
  }
  const flaggedAbove = Math.min(...lines);
  if (reading <= flaggedAbove) {
    return null;
  }
  const round = (value: number | null) =>
    value === null ? null : Math.round(value * 1000) / 1000;

  return {
    signal: rule.signal,
    now: round(reading) ?? 0,
    before: round(was),
    team: round(all),
    rose: was !== null && reading > (worseLine(was, rule.share) ?? reading),
    trails: all !== null && reading > (worseLine(all, rule.share) ?? reading),
    flaggedAbove: round(flaggedAbove) ?? 0,
    currency: rule.share ? null : 'USD',
  };
};

const worthImprovingOf = (
  teamId: string,
  span: Span,
): StationWorthImprovingResponseDto[] => {
  const team = runsIn(teamId, span.now);
  const before = runsIn(teamId, span.before);

  return profilesOfTeam(teamId)
    .flatMap((profile) => {
      const now = team.filter((run) => run.stationId === profile.stationId);
      if (now.length < SIGNAL_FLOOR) {
        return [];
      }
      const was = before.filter((run) => run.stationId === profile.stationId);
      const signals = SIGNALS.flatMap((rule) => {
        const reading = signalOf(rule, now, was, team);
        return reading ? [reading] : [];
      });
      if (signals.length === 0) {
        return [];
      }
      const worstBy = Math.min(
        10,
        Math.max(
          ...signals.map((each) => {
            const compared = Math.min(
              ...[each.before, each.team].filter(
                (value): value is number => value !== null && value > 0,
              ),
            );
            return Number.isFinite(compared) ? each.now / compared : 1;
          }),
        ),
      );

      return [
        {
          lineId: profile.lineId,
          stationId: profile.stationId,
          runs: now.length,
          timedOut: now.filter(timedOut).length,
          signals,
          worstBy: Math.round(worstBy * 10) / 10,
          mixedCurrencies: false,
        },
      ];
    })
    .sort((one, other) => other.worstBy - one.worstBy);
};

const changesOfHeadline = (
  now: ReturnType<typeof headlineOf>,
  before: ReturnType<typeof headlineOf>,
) => ({
  spend: changeOf(
    now.spend?.amount ?? null,
    before.spend?.amount ?? null,
    'neither',
  ),
  mergedPullRequests: changeOf(
    now.mergedPullRequests,
    before.mergedPullRequests,
    'up',
  ),
  mergeRate: changeOf(now.mergeRate, before.mergeRate, 'up', 'points'),
  costPerMerge: changeOf(
    now.costPerMerge?.amount ?? null,
    before.costPerMerge?.amount ?? null,
    'down',
  ),
  taskToMerge: changeOf(
    now.taskToMerge.p50Ms,
    before.taskToMerge.p50Ms,
    'down',
  ),
  actionsPerTask: changeOf(now.actionsPerTask, before.actionsPerTask, 'down'),
  activePeople: changeOf(now.activePeople, before.activePeople, 'up'),
});

export const overviewOf = (
  teamId: string,
  name: PeriodName,
): InsightsOverviewResponseDto => {
  const span = spanOf(name);
  const headline = headlineOf(teamId, span.now);
  const markers = versionChangesOf(teamId).map((each) => each.marker);
  const runs = runsIn(teamId, span.now);

  return {
    period: span.period,
    headline,
    changes: changesOfHeadline(headline, headlineOf(teamId, span.before)),
    output: span.period.days.map((day) => {
      const window = dayWindow(day);
      const dayRuns = runs.filter((run) => within(run.at, window));
      const merged = mergedIn(teamId, window);

      return {
        day,
        runs: dayRuns.length,
        spend: moneyOf(paidOf(purposesOf(dayRuns))),
        unpriced: dayRuns.filter((run) => run.cost === null).length,
        mixedCurrencies: false,
        merged: merged.length,
        mergedTaskIds: merged.map((task) => task.id),
        changes: markers.filter((marker) => marker.firstRunAt.startsWith(day)),
      };
    }),
    outputCurrency: runs.length > 0 ? 'USD' : null,
    outputMixedCurrencies: false,
    spendByPurpose: purposesOf(runs),
    worthImproving: worthImprovingOf(teamId, span),
    leftOut: [],
    people: peopleNamed(headline.peopleIds),
  };
};

const flowStationsOf = (teamId: string, span: Span) => {
  const now = runsIn(teamId, span.now);
  const before = runsIn(teamId, span.before);
  const unansweredTasks = unansweredAsks(teamId);

  return profilesOfTeam(teamId).flatMap((profile) => {
    const runs = now.filter((run) => run.stationId === profile.stationId);
    if (runs.length === 0) {
      return [];
    }
    const taskIds = distinct(runs.map((run) => run.taskId));
    const tasksBefore = distinct(
      before
        .filter((run) => run.stationId === profile.stationId)
        .map((run) => run.taskId),
    ).length;
    const answered = runs.flatMap((run) =>
      run.humanAction ? [Date.parse(run.humanAction.at) - run.at] : [],
    );
    const unanswered = unansweredTasks.filter(
      (task) => task.stationId === profile.stationId,
    ).length;

    return [
      {
        lineId: profile.lineId,
        stationId: profile.stationId,
        tasks: taskIds.length,
        tasksBefore,
        tasksChange: changeOf(taskIds.length, tasksBefore, 'neither'),
        taskIds: taskIds.slice(0, 200),
        runs: runs.length,
        queued: spreadOf(
          runs.flatMap((run) => (run.queuedMs === null ? [] : [run.queuedMs])),
        ),
        running: spreadOf(
          runs.flatMap((run) =>
            run.runningMs === null ? [] : [run.runningMs],
          ),
        ),
        inbox: spreadOf(answered),
        asks: answered.length + unanswered,
        unanswered,
      },
    ];
  });
};

const deliveryIn = (teamId: string, window: Window) => {
  const tasks = tasksOfTeam(teamId);
  const opened = tasks.filter(
    (task) =>
      task.pullRequest !== null && within(task.pullRequest.openedAt, window),
  );
  const reviewed = tasks.filter(
    (task) =>
      typeof task.pullRequest?.firstReviewAt === 'number' &&
      within(task.pullRequest.firstReviewAt, window),
  );
  const merged = mergedIn(teamId, window);

  return { opened, reviewed, merged };
};

export const flowOf = (
  teamId: string,
  name: PeriodName,
): InsightsFlowResponseDto => {
  const span = spanOf(name);
  const now = deliveryIn(teamId, span.now);
  const before = deliveryIn(teamId, span.before);

  return {
    period: span.period,
    flow: {
      stations: flowStationsOf(teamId, span),
      delivery: {
        toPullRequest: spreadOf(
          now.opened.flatMap(({ openedAt, pullRequest }) =>
            pullRequest ? [pullRequest.openedAt - openedAt] : [],
          ),
        ),
        toFirstReview: spreadOf(
          now.reviewed.flatMap(({ pullRequest }) =>
            pullRequest
              ? [(pullRequest.firstReviewAt ?? 0) - pullRequest.openedAt]
              : [],
          ),
        ),
        toMerge: spreadOf(
          now.merged.flatMap(({ pullRequest }) =>
            pullRequest
              ? [
                  (pullRequest.closedAt ?? 0) -
                    (pullRequest.firstReviewAt ?? pullRequest.openedAt),
                ]
              : [],
          ),
        ),
        opened: now.opened.length,
        reviewed: now.reviewed.length,
        merged: now.merged.length,
        openedTaskIds: now.opened.map((task) => task.id),
        reviewedTaskIds: now.reviewed.map((task) => task.id),
        mergedTaskIds: now.merged.map((task) => task.id),
        changes: {
          opened: changeOf(now.opened.length, before.opened.length, 'up'),
          reviewed: changeOf(now.reviewed.length, before.reviewed.length, 'up'),
          merged: changeOf(now.merged.length, before.merged.length, 'up'),
        },
      },
    },
  };
};

const tallyChangesOf = (
  now: readonly HistoryRun[],
  before: readonly HistoryRun[],
): TallyDeltasResponseDto => {
  if (before.length === 0) {
    return {
      runsBefore: 0,
      runs: null,
      failed: null,
      resolutions: {
        accepted: null,
        sentBack: null,
        movedOn: null,
        failed: null,
        other: null,
      },
      successRate: null,
      merged: null,
      cost: null,
      median: null,
    };
  }
  const was = tallyOf(before);
  const is = tallyOf(now);
  const rate = (count: number, runs: number) => shareOf(count, runs);
  const compare = (
    current: number | null,
    previous: number | null,
    better: Better,
    unit: 'percent' | 'points' = 'percent',
  ) => changeOf(current, previous, better, unit);

  return {
    runsBefore: before.length,
    runs: compare(is.runs, was.runs, 'neither'),
    failed: compare(
      rate(is.failed, is.runs),
      rate(was.failed, was.runs),
      'down',
      'points',
    ),
    resolutions: {
      accepted: compare(
        is.resolutions.accepted,
        was.resolutions.accepted,
        'up',
      ),
      sentBack: compare(
        is.resolutions.sentBack,
        was.resolutions.sentBack,
        'down',
      ),
      movedOn: compare(
        is.resolutions.movedOn,
        was.resolutions.movedOn,
        'neither',
      ),
      failed: compare(is.resolutions.failed, was.resolutions.failed, 'down'),
      other: compare(is.resolutions.other, was.resolutions.other, 'neither'),
    },
    successRate: null,
    merged: compare(is.merged, was.merged, 'up'),
    cost: compare(costPerRunOf(now), costPerRunOf(before), 'down'),
    median: compare(is.medianMs, was.medianMs, 'down'),
  };
};

const seenOf = (runs: readonly HistoryRun[]) => {
  const tally = tallyOf(runs);
  return {
    accepted: tally.resolutions.accepted > 0,
    sentBack: tally.resolutions.sentBack > 0,
    merged: tally.merged > 0,
  };
};

const trendOf = (runs: readonly HistoryRun[], span: Span) =>
  span.period.days.map((day) => ({
    day,
    tally: tallyOf(runs.filter((run) => within(run.at, dayWindow(day)))),
  }));

const HOOK_FAILURES: Record<string, StationReportResponseDto['taskFailures']> =
  {
    station_triage: [
      {
        source: 'hook:notify-slack',
        code: 'loop',
        occurrences: 3,
        maxInARow: 3,
        taskIds: ['task_checkout'],
      },
    ],
  };

export const hookFailuresAt = (
  stationId: string,
): StationReportResponseDto['taskFailures'] => HOOK_FAILURES[stationId] ?? [];

export const runFailuresOf = (
  runs: readonly Pick<HistoryRun, 'runId' | 'ending' | 'failure'>[],
): RunFailureSummaryResponseDto[] => {
  const failed = runs.filter(countsAsFailed);
  return distinct(failed.map((run) => run.failure))
    .map((failure) => {
      const matching = failed.filter((run) => run.failure === failure);
      return {
        failure,
        runs: matching.length,
        runIds: matching.slice(0, 20).map((run) => run.runId),
      };
    })
    .sort((one, other) => other.runs - one.runs);
};

const countedOf = (
  tally: Parameters<typeof tallyCountOf>[0],
): TallyCountedResponseDto => {
  const counted = (key: keyof TallyCountedResponseDto) =>
    tallyCountOf(tally, key) > 0;

  return {
    failed: counted('failed'),
    stopped: counted('stopped'),
    checksPassed: counted('checksPassed'),
    checksFailed: counted('checksFailed'),
    accepted: counted('accepted'),
    sentBack: counted('sentBack'),
    passed: counted('passed'),
    merged: counted('merged'),
    cancelled: counted('cancelled'),
  };
};

const isDismissed = ({ dismissed }: { readonly dismissed: string | null }) =>
  nonEmpty(dismissed);

export const stationsOf = (
  teamId: string,
  name: PeriodName,
): InsightsStationsResponseDto => {
  const span = spanOf(name);
  const now = runsIn(teamId, span.now);
  const before = runsIn(teamId, span.before);
  const reports: StationReportResponseDto[] = profilesOfTeam(teamId).flatMap(
    (profile) => {
      const runs = now.filter((run) => run.stationId === profile.stationId);
      if (runs.length === 0) {
        return [];
      }
      const was = before.filter((run) => run.stationId === profile.stationId);

      return [
        {
          lineId: profile.lineId,
          stationId: profile.stationId,
          tally: tallyOf(runs),
          changes: tallyChangesOf(runs, was),
          seen: seenOf(runs),
          trend: trendOf(runs, span),
          taskFailures: hookFailuresAt(profile.stationId),
          runFailures: runFailuresOf(runs),
        },
      ];
    },
  );
  const team = tallyOf(now);

  return {
    period: span.period,
    team,
    teamChanges: tallyChangesOf(now, before),
    teamSeen: seenOf(now),
    teamCounted: countedOf(team),
    teamTrend: now.length === 0 ? [] : trendOf(now, span),
    stations: reports,
  };
};

const CHATS: Record<string, number> = {
  user_1: 7,
  user_2: 3,
  user_3: 2,
  user_4: 1,
};

const loadOf = (teamId: string, window: Window, unanswered: number) => {
  const runs = runsIn(teamId, window);
  const asked = runs.filter((run) => run.humanAction !== null);
  const tasks = distinct(runs.map((run) => run.taskId));
  const sentBack = asked.filter(
    (run) => runResolutionOf(run) === 'sent-back',
  ).length;
  const asks = asked.length + unanswered;

  return {
    asks,
    tasks: tasks.length,
    asksPerTask: shareOf(asks, tasks.length),
    toAnswer: spreadOf(
      asked.map((run) => Date.parse(run.humanAction?.at ?? '') - run.at),
    ),
    unanswered,
    sentBack,
    sentBackRate: shareOf(sentBack, runs.length),
    dismissed: runs.filter((run) => run.calls.some(isDismissed)).length,
    askedTaskIds: distinct(asked.map((run) => run.taskId)).slice(0, 200),
    dismissedTaskIds: distinct(
      runs
        .filter((run) => run.calls.some(isDismissed))
        .map((run) => run.taskId),
    ),
  };
};

// Agents took the questions of some runs that nobody on the team had to act on.
const agentAnswersOf = (runs: readonly HistoryRun[]) => {
  const answered = Math.floor(
    runs.filter((run) => run.humanAction === null).length / 5,
  );

  const passedOn = Math.floor(answered / 4);
  const reasons = {
    tooLate: Math.floor(answered / 8),
    runFailed: Math.floor(answered / 12),
    saidNothing: 0,
    atCeiling: Math.floor(answered / 15),
    paused: Math.floor(answered / 10),
    agentGone: 0,
    stopped: Math.floor(answered / 20),
    needsAPerson: 0,
    mayNotAnswer: Math.floor(answered / 16),
    notKnown: 0,
  };
  const handled = answered + passedOn;

  return {
    answered,
    passedOn,
    corrected: Math.floor(answered / 10),
    reasons,
    handledShare: shareOf(
      handled,
      handled + reasons.tooLate + reasons.runFailed + reasons.atCeiling,
    ),
  };
};

const lastActOf = (runs: readonly HistoryRun[], personId: string) =>
  runs
    .filter((run) => run.openedBy === personId)
    .reduce(
      (latest, run) =>
        Math.max(
          latest,
          run.humanAction ? Date.parse(run.humanAction.at) : run.at,
        ),
      0,
    );

export const peopleOf = (
  teamId: string,
  name: PeriodName,
): InsightsPeopleResponseDto => {
  const span = spanOf(name);
  const now = runsIn(teamId, span.now);
  const tasks = tasksOfTeam(teamId);
  const unanswered = unansweredAsks(teamId).length;
  const load = loadOf(teamId, span.now, unanswered);
  const before = loadOf(teamId, span.before, 0);
  const activeIn = (window: Window) =>
    distinct(runsIn(teamId, window).map((run) => run.openedBy ?? '')).filter(
      Boolean,
    );
  const active = activeIn(span.now);
  const weekly = activeIn({ from: Date.now() - 7 * DAY_MS, to: Date.now() });
  const monthly = activeIn({ from: Date.now() - 30 * DAY_MS, to: Date.now() });
  const people = active.map((personId) => {
    const opened = tasks.filter((task) => task.openedBy === personId);
    const firstSeen = Math.min(...opened.map((task) => task.openedAt));
    const scale = span.length / 30;

    return {
      personId,
      name: PEOPLE.find((person) => person.id === personId)?.name ?? null,
      tasksOpened: opened.filter((task) => within(task.openedAt, span.now))
        .length,
      actions: now
        .filter((run) => run.openedBy === personId)
        .reduce((total, run) => total + actionsOf(run), 0),
      chats: Math.round((CHATS[personId] ?? 0) * scale),
      firstSeenAt: new Date(firstSeen).toISOString(),
      lastActiveAt: new Date(lastActOf(now, personId)).toISOString(),
      isNew: within(firstSeen, span.now),
    };
  });

  return {
    period: span.period,
    load,
    loadChanges: {
      asksPerTask: changeOf(load.asksPerTask, before.asksPerTask, 'down'),
      toAnswer: changeOf(load.toAnswer.p50Ms, before.toAnswer.p50Ms, 'down'),
      sentBackRate: changeOf(
        load.sentBackRate,
        before.sentBackRate,
        'down',
        'points',
      ),
      dismissed: changeOf(load.dismissed, before.dismissed, 'down'),
    },
    agentAnswers: agentAnswersOf(now),
    adoption: {
      activeCount: active.length,
      activeChange: changeOf(active.length, activeIn(span.before).length, 'up'),
      newAdopterCount: people.filter((person) => person.isNew).length,
      weeklyCount: weekly.length,
      monthlyCount: monthly.length,
      stickiness: shareOf(weekly.length, monthly.length),
      people: people.sort((one, other) => other.actions - one.actions),
    },
  };
};

const TOOL_MODEL_SHARE: Readonly<Record<string, number>> = {
  station_triage: 0.18,
  station_review: 0.06,
};

const toolModelsCostOf = (run: HistoryRun): number =>
  (run.cost?.amount ?? 0) * (TOOL_MODEL_SHARE[run.stationId] ?? 0);

const harnessCostOf = (run: HistoryRun): number =>
  (run.cost?.amount ?? 0) - toolModelsCostOf(run);

const totalCostOf = (run: HistoryRun): number => run.cost?.amount ?? 0;

const slicesOf = (
  runs: readonly HistoryRun[],
  keyOf: (run: HistoryRun) => string | null,
  kind: CostSliceResponseDto['kind'],
  amountOf: (run: HistoryRun) => number = totalCostOf,
): CostSliceResponseDto[] => {
  const total = sumOf(runs.map(totalCostOf));
  const slice = (
    sliceKind: CostSliceResponseDto['kind'],
    key: string | null,
    matching: readonly HistoryRun[],
    amount: number,
  ): CostSliceResponseDto => ({
    kind: sliceKind,
    key,
    amount: cents(amount),
    share: shareOf(amount, total),
    runs: matching.length,
    traced: true,
  });
  const own = distinct(runs.map(keyOf)).map((key) => {
    const matching = runs.filter((run) => keyOf(run) === key);
    return slice(kind, key, matching, sumOf(matching.map(amountOf)));
  });
  const metered = runs.filter((run) => toolModelsCostOf(run) > 0);
  const toolModels =
    amountOf === harnessCostOf && metered.length > 0
      ? [
          slice(
            'tool-models',
            null,
            metered,
            sumOf(metered.map(toolModelsCostOf)),
          ),
        ]
      : [];

  return [...own, ...toolModels].sort(
    (one, other) => other.amount - one.amount,
  );
};

const repositoryOf = (run: HistoryRun): string | null =>
  run.repositories[0] ?? null;

const flowOfCost = (runs: readonly HistoryRun[]) => {
  const priced = runs.filter((run) => run.cost !== null);
  const nodeId = (kind: string, key: string | null) => `${kind}:${key ?? ''}`;
  const nodesOf = (
    kind: CostFlowNodeResponseDto['kind'],
    keyOf: (run: HistoryRun) => string | null,
  ): CostFlowNodeResponseDto[] =>
    slicesOf(priced, keyOf, kind).map(({ key }) => ({
      id: nodeId(kind, key),
      kind,
      key,
    }));
  const metered = priced.filter((run) => toolModelsCostOf(run) > 0);
  const nodes: CostFlowNodeResponseDto[] = [
    ...nodesOf('model', (run) => run.model),
    ...(metered.length > 0
      ? [
          {
            id: nodeId('tool-models', null),
            kind: 'tool-models' as const,
            key: null,
          },
        ]
      : []),
    ...nodesOf('station', (run) => run.stationId),
    ...nodesOf('repository', repositoryOf),
  ];
  const linksBetween = (
    source: (run: HistoryRun) => string,
    target: (run: HistoryRun) => string,
    amountOf: (run: HistoryRun) => number = totalCostOf,
    from: readonly HistoryRun[] = priced,
  ): CostFlowLinkResponseDto[] => {
    const sums = new Map<string, number>();
    for (const run of from) {
      const key = `${source(run)}>${target(run)}`;
      sums.set(key, (sums.get(key) ?? 0) + amountOf(run));
    }
    return [...sums]
      .map(([key, amount]) => {
        const [from = '', to = ''] = key.split('>');
        return { source: from, target: to, amount: cents(amount) };
      })
      .sort((one, other) => other.amount - one.amount);
  };

  return {
    nodes,
    links: [
      ...linksBetween(
        (run) => nodeId('model', run.model),
        (run) => nodeId('station', run.stationId),
        harnessCostOf,
      ),
      ...linksBetween(
        () => nodeId('tool-models', null),
        (run) => nodeId('station', run.stationId),
        toolModelsCostOf,
        metered,
      ),
      ...linksBetween(
        (run) => nodeId('station', run.stationId),
        (run) => nodeId('repository', repositoryOf(run)),
      ),
    ],
  };
};

const cacheOf = (runs: readonly HistoryRun[]) => {
  const counted = runs.flatMap((run) =>
    typeof run.tokens?.input === 'number' &&
    typeof run.tokens.cacheRead === 'number'
      ? [run.tokens]
      : [],
  );
  if (counted.length === 0) {
    return { input: null, cacheRead: null, cacheWrite: null, cacheRate: null };
  }
  const input = sumOf(counted.map((each) => each.input ?? 0));
  const cacheRead = sumOf(counted.map((each) => each.cacheRead ?? 0));
  const cacheWrite = sumOf(counted.map((each) => each.cacheWrite ?? 0));

  return {
    input,
    cacheRead,
    cacheWrite,
    cacheRate: shareOf(cacheRead, input + cacheRead + cacheWrite),
  };
};

const meteredOf = (runs: readonly HistoryRun[]): number | null =>
  spendOf(runs) === null ? null : sumOf(runs.map(toolModelsCostOf));

export const costOf = (
  teamId: string,
  name: PeriodName,
): InsightsCostResponseDto => {
  const span = spanOf(name);
  const runs = runsIn(teamId, span.now);
  const spend = spendOf(runs);
  const purposes = purposesOf(runs);
  const paid = paidOf(purposes);

  return {
    period: span.period,
    cost: {
      spend: moneyOf(paid),
      runSpend: moneyOf(spend),
      byPurpose: purposes,
      meteredSpend: moneyOf(meteredOf(runs)),
      unpriced: runs.filter((run) => run.cost === null).length,
      mixedCurrencies: false,
      byHarness: slicesOf(runs, (run) => run.harness, 'harness', harnessCostOf),
      byModel: slicesOf(runs, (run) => run.model, 'model', harnessCostOf),
      byStation: slicesOf(runs, (run) => run.stationId, 'station'),
      byRepository: slicesOf(runs, repositoryOf, 'repository'),
      ...flowOfCost(runs),
      cache: cacheOf(runs),
      cacheByStation: distinct(runs.map((run) => run.stationId))
        .map((stationId): StationCacheUseResponseDto => ({
          stationId,
          ...cacheOf(runs.filter((run) => run.stationId === stationId)),
        }))
        .sort((one, other) => (other.input ?? -1) - (one.input ?? -1)),
    },
    spendChange: changeOf(
      paid,
      paidOf(purposesOf(runsIn(teamId, span.before))),
      'neither',
    ),
  };
};

type RunQuery = NonNullable<ListInsightsTracesData['query']>;

const RUN_MATCHERS: {
  readonly [key in keyof RunQuery]?: (
    run: HistoryRun,
    value: string,
  ) => boolean;
} = {
  lineId: (run, value) => run.lineId === value,
  stationId: (run, value) => run.stationId === value,
  outcome: (run, value) =>
    value === 'failed' ? countsAsFailed(run) : run.ending === value,
  pullRequestState: (run, value) => run.pullRequestState === value,
  humanAction: (run, value) => run.humanAction?.kind === value,
  resolution: (run, value) =>
    run.ending !== 'cancelled' && runResolutionOf(run) === value,
  asked: (run, value) => value !== 'true' || run.humanAction !== null,
  harness: (run, value) => run.harness === value,
  model: (run, value) => (run.model ?? '') === value,
  repository: (run, value) => run.repositories.includes(value),
  fingerprint: (run, value) => run.fingerprint === value,
  taskId: (run, value) => run.taskId === value,
  taskIds: (run, value) => value.split(',').includes(run.taskId),
  personId: (run, value) => run.openedBy === value,
  day: (run, value) => dayOf(run.at) === value,
  week: (run, value) => weekOf(run.at) === value,
  skillEnabled: (run, value) => run.skillsEnabled.includes(value),
  skillUsed: (run, value) => run.skillsUsed.includes(value),
  server: (run, value) => run.calls.some((call) => call.server === value),
  serverFailed: (run, value) =>
    run.calls.some((call) => call.server === value && call.failed > 0),
  dismissedServer: (run, value) =>
    run.calls.some((call) => call.server === value && call.dismissed !== null),
  dismissedTool: (run, value) =>
    run.calls.some((call) => call.dismissed === value),
};

const UNFINISHED_MATCHERS: {
  readonly [key in keyof RunQuery]?: (
    run: UnfinishedRun,
    value: string,
  ) => boolean;
} = {
  lineId: (run, value) => run.lineId === value,
  stationId: (run, value) => run.stationId === value,
  harness: (run, value) => run.harness === value,
  taskId: (run, value) => run.taskId === value,
  taskIds: (run, value) => value.split(',').includes(run.taskId),
  personId: (run, value) => run.openedBy === value,
};

type UnfinishedRun = {
  readonly runId: string;
  readonly taskId: string;
  readonly lineId: string;
  readonly stationId: string;
  readonly openedBy: string | null;
  readonly harness: string;
  readonly model: string | null;
  readonly progress: 'queued' | 'in-progress' | 'stopping';
  readonly queuedAt: string;
  readonly startedAt: string | null;
};

const LISTING_PARAMS = ['range'];

const unfinishedIn = (
  teamId: string,
  params: URLSearchParams,
): UnfinishedRun[] => {
  const filters = [...params.entries()].filter(
    ([key, value]) => value !== '' && !LISTING_PARAMS.includes(key),
  );

  if (filters.some(([key]) => !(key in UNFINISHED_MATCHERS))) {
    return [];
  }

  const lines = world().lines[teamId] ?? [];

  return (world().tasks[teamId] ?? [])
    .flatMap((task) =>
      (world().runs[task.id] ?? []).flatMap((run) => {
        const stationId = run.station?.id;
        const line = lines.find((each) =>
          each.stations.some((station) => station.id === stationId),
        );

        return run.progress !== null &&
          stationId !== undefined &&
          stationId !== '' &&
          line
          ? [
              {
                runId: run.id,
                taskId: task.id,
                lineId: line.id,
                stationId,
                openedBy: task.createdBy?.id ?? null,
                harness: run.harness,
                model: null,
                progress: run.progress,
                queuedAt: run.startedAt,
                startedAt: run.progress === 'queued' ? null : run.startedAt,
              },
            ]
          : [];
      }),
    )
    .filter((run) =>
      filters.every(
        ([key, value]) =>
          isKeyOf(UNFINISHED_MATCHERS, key) &&
          (UNFINISHED_MATCHERS[key]?.(run, value) ?? false),
      ),
    )
    .sort((one, other) => other.queuedAt.localeCompare(one.queuedAt));
};

const RANGE_HOURS: Record<InsightsTracesResponseDto['range'], number> = {
  '30m': 0.5,
  '1h': 1,
  '6h': 6,
  '1d': 24,
  '3d': 72,
  '7d': 168,
  '14d': 336,
  '30d': 720,
  '90d': 2160,
};

const rangeNameOf = (raw: string | null): InsightsTracesResponseDto['range'] =>
  raw !== null && isKeyOf(RANGE_HOURS, raw) ? raw : '30d';

const BUCKETS = 30;

const HOUR_MS = 3_600_000;

type ListedRun =
  | { readonly kind: 'ended'; readonly run: HistoryRun }
  | { readonly kind: 'unfinished'; readonly run: UnfinishedRun };

const latestOf = (listed: ListedRun): number =>
  listed.kind === 'ended'
    ? listed.run.at
    : Date.parse(listed.run.startedAt ?? listed.run.queuedAt);

const startOf = (listed: ListedRun): number =>
  Date.parse(
    listed.kind === 'ended'
      ? (listed.run.startedAt ?? listed.run.queuedAt ?? listed.run.endedAt)
      : listed.run.queuedAt,
  );

const traceOf = (
  teamId: string,
  taskId: string,
  listed: readonly ListedRun[],
  total: number,
): InsightsTraceResponseDto | null => {
  const task = tracedTaskOf(teamId, taskId);

  if (!task) {
    return null;
  }

  const ordered = [...listed].sort(
    (one, other) =>
      Number(other.kind === 'unfinished') - Number(one.kind === 'unfinished') ||
      latestOf(other) - latestOf(one),
  );
  const ended = ordered.flatMap((each) =>
    each.kind === 'ended' ? [each.run] : [],
  );
  const startedAt = Math.min(...ordered.map(startOf));
  const costs = ended.flatMap((run) => (run.cost ? [run.cost.amount] : []));
  const stationOf = (stationId: string) => task.stations.get(stationId) ?? null;
  const stations = new Map(
    [...ordered.map((each) => stationOf(each.run.stationId)), task.station]
      .filter((each) => each !== null)
      .map((each) => [each.stationId, each]),
  );

  return {
    taskId,
    title: task.title,
    input: task.input,
    output:
      ordered
        .map((each) => task.outputs.get(each.run.runId))
        .find((each) => each !== undefined) ?? null,
    station: task.station,
    stations: [...stations.values()].sort(
      (one, other) => one.position - other.position,
    ),
    startedAt: new Date(startedAt).toISOString(),
    ms:
      ended.length === ordered.length
        ? Math.max(...ended.map((run) => run.at)) - startedAt
        : null,
    errors: ended.filter((run) => run.ending === 'failed').length,
    cost: costs.length
      ? {
          amount: cents(costs.reduce((sum, each) => sum + each, 0)),
          currency: 'USD',
        }
      : null,
    total: Math.max(total, ordered.length),
    runs: ordered.map((each) =>
      each.kind === 'ended'
        ? {
            runId: each.run.runId,
            station: stationOf(each.run.stationId),
            progress: null,
            ending: each.run.ending,
            failure: each.run.failure,
            openedBy: each.run.openedBy,
            harness: each.run.harness,
            model: each.run.model,
            startedAt:
              each.run.startedAt ?? each.run.queuedAt ?? each.run.endedAt,
            endedAt: each.run.endedAt,
            ms: each.run.ms,
            errors: each.run.ending === 'failed' ? 1 : 0,
            cost: each.run.cost,
          }
        : {
            runId: each.run.runId,
            station: stationOf(each.run.stationId),
            progress: each.run.progress,
            ending: null,
            failure: null,
            openedBy: each.run.openedBy,
            harness: each.run.harness,
            model: each.run.model,
            startedAt: each.run.startedAt ?? each.run.queuedAt,
            endedAt: null,
            ms: null,
            errors: null,
            cost: null,
          },
    ),
  };
};

export const insightsTracesOf = (
  teamId: string,
  params: URLSearchParams,
): InsightsTracesResponseDto => {
  const range = rangeNameOf(params.get('range'));
  const to = Date.now();
  const from =
    range === '7d' || range === '30d' || range === '90d'
      ? spanOf(range).now.from
      : to - RANGE_HOURS[range] * HOUR_MS;
  const inRange = runsIn(teamId, { from, to });
  const narrowed = [...params.entries()].some(
    ([key, value]) => value !== '' && !LISTING_PARAMS.includes(key),
  );
  const matching = inRange.filter((run) =>
    Object.entries(RUN_MATCHERS).every(([key, matches]) => {
      const value = params.get(key);
      return !nonEmpty(value) || matches(run, value);
    }),
  );
  const unfinished = unfinishedIn(teamId, params);
  const totals = new Map<string, number>();

  for (const run of [
    ...(narrowed ? inRange : matching),
    ...(narrowed ? unfinishedIn(teamId, new URLSearchParams()) : unfinished),
  ]) {
    totals.set(run.taskId, (totals.get(run.taskId) ?? 0) + 1);
  }

  const byTask = new Map<string, ListedRun[]>();

  for (const listed of [
    ...unfinished.map((run) => ({ kind: 'unfinished' as const, run })),
    ...matching.map((run) => ({ kind: 'ended' as const, run })),
  ]) {
    byTask.set(listed.run.taskId, [
      ...(byTask.get(listed.run.taskId) ?? []),
      listed,
    ]);
  }

  const traces = [...byTask]
    .flatMap(([taskId, listed]) => {
      const trace = traceOf(teamId, taskId, listed, totals.get(taskId) ?? 0);
      return trace
        ? [{ trace, latest: Math.max(...listed.map(latestOf)) }]
        : [];
    })
    .sort(
      (one, other) =>
        Number(other.trace.ms === null) - Number(one.trace.ms === null) ||
        other.latest - one.latest,
    );
  const width = (to - from) / BUCKETS;

  return {
    range,
    from: new Date(from).toISOString(),
    to: new Date(to).toISOString(),
    volume: Array.from({ length: BUCKETS }, (_, at) => {
      const start = from + at * width;
      const inside = traces.filter(
        ({ latest }) =>
          Math.min(Math.max(latest, from), to - 1) >= start &&
          Math.min(Math.max(latest, from), to - 1) < start + width,
      );

      return {
        from: new Date(start).toISOString(),
        to: new Date(start + width).toISOString(),
        count: inside.length,
        errors: inside.reduce((sum, each) => sum + each.trace.errors, 0),
      };
    }),
    traces: traces.map(({ trace }) => trace),
    matched: matching.length + unfinished.length,
    truncated: false,
    people: peopleNamed(
      traces.flatMap(({ trace }) => trace.runs.map((run) => run.openedBy)),
    ),
  };
};
