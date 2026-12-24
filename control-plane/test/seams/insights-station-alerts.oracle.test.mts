// When an alert of a station fires, resolves and reopens. Each check reads the station's newest measured run, which
// can be an earlier one again once a later run no longer counts for the station.
//
//   run 1 high, run 2 low, run 3 low             // → resolved, for a rule over 2 runs
//   run 1 high, run 2 low, run 3 low, run 2 low  // → the same: run 2 counted before
//   run 1 high, run 5 high, run 5 low            // → still open: run 5 was corrected, which is no new run
import { StationAlertState } from '@insights/domain/aggregates/station-alert-state.aggregate';
import { AlertId } from '@insights/domain/value-objects/alert-id.vo';
import { AlertRule } from '@insights/domain/value-objects/alert-rule.vo';
import { TEAM, WORKSPACE } from '@insights/runs.fake-spec';
import { itemAt } from '@shared-kernel/domain/item-at';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, sequences } from './histories';

// The number of a run is also what it reads, over a hundred for a high one.
const valueOf = (run: string, high: boolean): number =>
  Number(run.slice(4)) + (high ? 100 : 0);

const runRead = (value: number): string => `run ${value % 100}`;

const at = (minute: number): Date => new Date(Date.UTC(2026, 8, 30, 9, minute));

const STATION = {
  workspaceId: WORKSPACE,
  teamId: TEAM,
  lineId: LineId.of('line_1'),
  stationId: StationId.of('station_1'),
};

// A run reads the other way once it is corrected.
const READINGS = {
  'run 1 high': { run: 'run 1', high: true },
  'run 2 low': { run: 'run 2', high: false },
  'run 3 low': { run: 'run 3', high: false },
  'run 4 low': { run: 'run 4', high: false },
  'run 5 high': { run: 'run 5', high: true },
  'run 1 low': { run: 'run 1', high: false },
  'run 2 high': { run: 'run 2', high: true },
  'run 5 low': { run: 'run 5', high: false },
  'too few runs': null,
  'rule removed': null,
} as const;

const CHECKS = [
  'run 1 high',
  'run 2 low',
  'run 3 low',
  'run 4 low',
  'run 5 high',
  'run 1 low',
  'run 2 high',
  'run 5 low',
  'too few runs',
  'rule removed',
] as const;

type Check = (typeof CHECKS)[number];

interface Expected {
  readonly alerts: number;
  readonly open: boolean;
  readonly told: readonly string[];
  // How many checks changed what is kept.
  readonly changes: number;
  // The run each alert fired on, and the one read when it last did so or reopened.
  readonly firedOn: readonly string[];
  readonly readAt: readonly string[];
}

// An alert resolves after as many low runs as its rule compares, and can reopen until twice as many.
const expectedOf = (over: number, checks: readonly Check[]): Expected => {
  const told: string[] = [];
  // The runs read since it fired, and how many of them count towards resolving it.
  const known = new Set<string>();
  let low = 0;
  const firedOn: string[] = [];
  const readAt: string[] = [];
  let alerts = 0;
  let changes = 0;
  let open = false;
  let cooling = false;

  for (const check of checks) {
    const reading = READINGS[check];
    const counted = reading !== null && known.has(reading.run);

    if (
      reading?.high === true
        ? !open || low > 0 || !counted
        : reading
          ? (open || cooling) && !counted
          : check === 'rule removed' && open
    ) {
      changes += 1;
    }
    if (check === 'rule removed' && open) {
      told.push('station-alert.resolved');
      open = false;
      cooling = false;
    }
    if (reading?.high === true) {
      if (!open) {
        told.push(cooling ? 'station-alert.reopened' : 'station-alert.fired');
        if (cooling) {
          readAt.pop();
        } else {
          alerts += 1;
          known.clear();
          firedOn.push(reading.run);
        }
        readAt.push(reading.run);
      }
      open = true;
      cooling = false;
      known.add(reading.run);
      low = 0;
    }
    if (reading?.high === false && (open || cooling) && !counted) {
      known.add(reading.run);
      low += 1;
      if (open && low >= over) {
        told.push('station-alert.resolved');
        open = false;
        cooling = true;
      }
      cooling = cooling && low < over * 2;
    }
  }

  return { alerts, open, told, changes, firedOn, readAt };
};

oracleProperty({
  id: 'insights-station-alerts',
  law: {
    statement:
      'An alert fires on the first high reading, resolves once as many different runs read low as its rule compares, and reopens on a high reading until twice as many did. A run counts once however often it is read, and one that read high does not count when it is corrected to read low. An alert whose rule is removed resolves at once and does not reopen. It names the run it fired on and that run’s task, and shows what it read when it fired or last reopened. A check that tells nothing new changes nothing.',
    authority:
      "Decided on 2026-12-23: a run that read high while the alert was open never counts towards resolving it, even once corrected. station-alert-state.aggregate.spec.ts: 'resolves only once the reading has stayed clear for as many further measured runs as it compares', 'counts a measured run once however often it is read', 'reopens the alert it last resolved when the station crosses again soon after, rather than firing another', 'fires a new alert once the station has stayed clear past its cooldown runs', and 'resolves at once an alert whose rule the station no longer sets, and fires anew if it comes back', 'fires an alert on the newest measured run whose reading meets a condition', and 'resolves with the task the alert fired on'.",
    limits:
      'Not more runs than an alert remembers. Not edited thresholds, several rules, or how a reading is measured.',
  },
  owns: [
    'src/contexts/insights/domain/aggregates/station-alert-state.aggregate.ts#StationAlertState.check',
    'src/contexts/insights/domain/aggregates/station-alert-state.aggregate.ts#StationAlertState.inCooldown',
    'src/contexts/insights/domain/value-objects/alert-firing.vo.ts#AlertFiring.seenClear',
    'src/contexts/insights/domain/value-objects/alert-firing.vo.ts#AlertFiring.seenCrossed',
    'src/contexts/insights/domain/value-objects/alert-firing.vo.ts#AlertFiring.reopened',
    'src/contexts/insights/domain/value-objects/alert-firing.vo.ts#AlertFiring.resolved',
  ],
  histories: [
    ...[1, 2, 3].flatMap((over) =>
      sequences(CHECKS, 4).map((checks) => ({
        over,
        checks: ['run 1 high', ...checks] as readonly Check[],
      })),
    ),
    // With an alert behind it that can no longer reopen.
    ...sequences(CHECKS, 3).map((checks) => ({
      over: 1,
      checks: [
        'run 1 high',
        'run 2 low',
        'run 3 low',
        'run 5 high',
        ...checks,
      ] as readonly Check[],
    })),
  ],
  label: ({ over, checks }) => `over ${over}: ${checks.join(', ')}`,
  resolve: (history) => history,
  model: ({ over, checks }) => expectedOf(over, checks),
  driver: noting(({ over, checks }, observe) => {
    const rule = AlertRule.of({ measure: 'failed_rate', above: 50, over });
    let ids = 0;
    let state = StationAlertState.start(STATION);
    let changes = 0;
    const told: string[] = [];

    checks.forEach((check, index) => {
      const reading = READINGS[check];

      const next = state.check(
        check === 'rule removed'
          ? []
          : [
              {
                rule,
                reading: reading && {
                  value: valueOf(reading.run, reading.high),
                  baseline: null,
                  runId: RunId.of(reading.run),
                  taskId: TaskId.of(`task of ${reading.run}`),
                },
              },
            ],
        at(index),
        () => {
          ids += 1;
          // Ids that go down, so that only the moments tell which alert is the newest.
          return AlertId.of(`alert_${9 - ids}`);
        },
      );

      changes += next === state ? 0 : 1;
      told.push(...next.pullEvents().map((each) => each.kind));
      // Stored and read back, the latest alert first.
      state = StationAlertState.rehydrate({
        station: STATION,
        firings: [...next.firings].sort((one, other) =>
          one.id.value < other.id.value ? -1 : 1,
        ),
        version: index,
      });
    });

    const fired = [...state.firings].reverse();

    observe('alerts', {
      alerts: state.firings.length,
      open: state.open.length === 1,
      told,
      changes,
      firedOn: fired.map((each) =>
        each.taskId.value === `task of ${each.runId.value}`
          ? each.runId.value
          : `${each.runId.value} for ${each.taskId.value}`,
      ),
      readAt: fired.map((each) => runRead(each.reading.value)),
    });
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'alerts',
      'fires, resolves and reopens in time',
      seen(observations, 'alerts'),
      expected,
    ) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 1 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'the alert is lost',
      law: 'fires, resolves and reopens in time',
      history: { enumerated: 1 },
      corrupt: saying('alerts', null),
    },
  ],
});

// A line can raise or lower the threshold of a rule while its alert is open. The same runs then read high or low
// against the new one.
const THRESHOLDS = { 'above 10': 10, 'above 20': 20, 'above 40': 40 } as const;
const VALUES = { 'reads 5': 5, 'reads 15': 15, 'reads 30': 30 } as const;

const EDITED = Object.keys(THRESHOLDS).flatMap((threshold) =>
  Object.keys(VALUES).map((value) => `${threshold}, ${value}`),
);

const editedOf = (step: string) => {
  const [threshold, value] = step.split(', ');

  return {
    threshold:
      Object.entries(THRESHOLDS).find(([name]) => name === threshold)?.[1] ?? 0,
    value: Object.entries(VALUES).find(([name]) => name === value)?.[1] ?? 0,
  };
};

oracleProperty({
  id: 'insights-edited-station-alerts',
  law: {
    statement:
      'While an alert is open, a reading that is high against an edited threshold judges the alert by it: the alert then shows the new threshold and that reading. A reading that is low leaves the threshold and the reading it shows as they were. One that reopens shows the threshold and the reading it reopened on.',
    authority:
      "station-alert-state.aggregate.spec.ts: 'keeps an alert open, judged by the new threshold, when its threshold changes and the station still crosses it', 'resolves an alert once its edited threshold has stayed uncrossed long enough', and 'changes only the alerts that read something new'.",
    limits: 'Not a rule edited to compare another number of runs.',
  },
  owns: [
    'src/contexts/insights/domain/aggregates/station-alert-state.aggregate.ts#StationAlertState.check',
    'src/contexts/insights/domain/value-objects/alert-firing.vo.ts#AlertFiring.rejudged',
  ],
  // Over more runs than are read, so that it stays open, and over one, so that it resolves and reopens.
  histories: [9, 1].flatMap((over) =>
    sequences(EDITED, 3).map((steps) => ({
      over,
      steps: ['above 10, reads 15', ...steps],
    })),
  ),
  label: ({ over, steps }) => `over ${over}: ${steps.join('; ')}`,
  resolve: (history) => history,
  model: ({ over, steps }) => {
    let shown = { threshold: 0, value: 0 };
    let open = false;

    for (const { threshold, value } of steps.map(editedOf)) {
      if (value > threshold && (!open || threshold !== shown.threshold)) {
        shown = { threshold, value };
      }
      open = value > threshold || (open && over > 1);
    }

    return shown;
  },
  driver: noting(({ over, steps }, observe) => {
    let state = StationAlertState.start(STATION);

    steps.map(editedOf).forEach(({ threshold, value }, index) => {
      state = state.check(
        [
          {
            rule: AlertRule.of({
              measure: 'failed_rate',
              above: threshold,
              over,
            }),
            reading: {
              value,
              baseline: null,
              runId: RunId.of(`run ${index}`),
              taskId: TaskId.of('task_1'),
            },
          },
        ],
        at(index),
        () => AlertId.of(`alert_${index}`),
      );
    });

    const last = itemAt(state.firings, state.firings.length - 1);

    observe('shown', {
      threshold: last?.rule.threshold,
      value: last?.reading.value,
    });
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'shown',
      'judged by the threshold it last crossed',
      seen(observations, 'shown'),
      expected,
    ) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 1 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'the alert is lost',
      law: 'judged by the threshold it last crossed',
      history: { enumerated: 1 },
      corrupt: saying('shown', null),
    },
  ],
});

// A station can set several rules. Each is watched as if it were the only one.
const HEARD = ['high', 'low', 'nothing'] as const;
const PAIRS = HEARD.flatMap((sentBack) =>
  HEARD.map((failed) => ({ sentBack, failed })),
);

const RULES = {
  sentBack: AlertRule.of({ measure: 'sent_back_rate', above: 0.5, over: 1 }),
  failed: AlertRule.of({ measure: 'failed_rate', above: 0.5, over: 2 }),
} as const;

const watchedAlone = (
  heard: readonly (typeof HEARD)[number][],
  over: number,
): readonly string[] => {
  const alerts: string[] = [];
  let lows = 0;

  for (const each of heard) {
    const last = alerts[alerts.length - 1];

    if (each === 'low' && alerts.length > 0) {
      lows += 1;
      if (last === 'open' && lows >= over) {
        alerts[alerts.length - 1] = 'resolved';
      }
    }
    if (each === 'high') {
      if (alerts.length === 0 || (last === 'resolved' && lows >= over * 2)) {
        alerts.push('open');
      } else {
        alerts[alerts.length - 1] = 'open';
      }
      lows = 0;
    }
  }

  return alerts;
};

oracleProperty({
  id: 'insights-several-station-alerts',
  law: {
    statement:
      'Each rule of a station fires, resolves and reopens its own alerts, whatever its other rules read. The first of two rules alike is the one watched.',
    authority:
      "station-alert-state.aggregate.spec.ts: 'watches each condition apart' and 'fires once for two identical rules'.",
    limits: 'Two rules.',
  },
  owns: [
    'src/contexts/insights/domain/aggregates/station-alert-state.aggregate.ts#StationAlertState.check',
    'src/contexts/insights/domain/aggregates/station-alert-state.aggregate.ts#StationAlertState.inCooldown',
    'src/contexts/insights/domain/aggregates/station-alert-state.aggregate.ts#firstOfEach',
  ],
  histories: sequences(PAIRS, 4),
  label: (pairs) =>
    pairs.map((each) => `${each.sentBack} and ${each.failed}`).join('; ') ||
    'nothing',
  resolve: (pairs) => pairs,
  model: (pairs) => ({
    sentBack: watchedAlone(
      pairs.map((each) => each.sentBack),
      1,
    ),
    failed: watchedAlone(
      pairs.map((each) => each.failed),
      2,
    ),
  }),
  driver: noting((pairs, observe) => {
    let state = StationAlertState.start(STATION);
    let ids = 0;

    pairs.forEach((pair, index) => {
      const readingOf = (heard: (typeof HEARD)[number]) =>
        heard === 'nothing'
          ? null
          : {
              value: heard === 'high' ? 1 : 0,
              baseline: null,
              runId: RunId.of(`run ${index}`),
              taskId: TaskId.of('task_1'),
            };

      state = state.check(
        [
          { rule: RULES.sentBack, reading: readingOf(pair.sentBack) },
          { rule: RULES.failed, reading: readingOf(pair.failed) },
          // The same rule again, which would say the opposite.
          {
            rule: RULES.failed,
            reading: readingOf(pair.failed === 'high' ? 'low' : 'high'),
          },
        ],
        at(index),
        () => {
          ids += 1;
          return AlertId.of(`alert_${ids}`);
        },
      );
    });

    const alertsOf = (rule: AlertRule) =>
      state.firings
        .filter((each) => each.rule.equals(rule))
        .map((each) => (each.open ? 'open' : 'resolved'));

    observe('alerts', {
      sentBack: alertsOf(RULES.sentBack),
      failed: alertsOf(RULES.failed),
    });
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'alerts',
      'each rule by itself',
      seen(observations, 'alerts'),
      expected,
    ) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 1 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'nothing is told',
      law: 'each rule by itself',
      history: { enumerated: 1 },
      corrupt: saying('alerts', 'nothing'),
    },
  ],
});
