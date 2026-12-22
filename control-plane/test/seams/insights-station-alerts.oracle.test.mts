// When an alert of a station fires, resolves and reopens. Each check reads the station's newest measured run, which
// can be an earlier one again once a later run no longer counts for the station.
//
//   run 1 high, run 2 low, run 3 low             // → resolved, for a rule over 2 runs
//   run 1 high, run 2 low, run 3 low, run 2 low  // → the same: run 2 counted before
import { StationAlertState } from '@insights/domain/aggregates/station-alert-state.aggregate';
import { AlertId } from '@insights/domain/value-objects/alert-id.vo';
import { AlertRule } from '@insights/domain/value-objects/alert-rule.vo';
import { TEAM, WORKSPACE } from '@insights/runs.fake-spec';
import { firstOf } from '@shared-kernel/domain/item-at';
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

// Every run reads the same way each time: see the limits.
const READINGS = {
  'run 1 high': { run: 'run 1', high: true },
  'run 2 low': { run: 'run 2', high: false },
  'run 3 low': { run: 'run 3', high: false },
  'run 4 low': { run: 'run 4', high: false },
  'run 5 high': { run: 'run 5', high: true },
  'too few runs': null,
  'rule removed': null,
} as const;

const CHECKS = [
  'run 1 high',
  'run 2 low',
  'run 3 low',
  'run 4 low',
  'run 5 high',
  'too few runs',
  'rule removed',
] as const;

type Check = (typeof CHECKS)[number];

interface Expected {
  readonly alerts: number;
  readonly open: boolean;
  readonly told: readonly string[];
  // The run each alert fired on, and the one read when it last did so or reopened.
  readonly firedOn: readonly string[];
  readonly readAt: readonly string[];
}

// An alert resolves after as many low runs as its rule compares, and can reopen until twice as many.
const expectedOf = (over: number, checks: readonly Check[]): Expected => {
  const told: string[] = [];
  const low = new Set<string>();
  const firedOn: string[] = [];
  const readAt: string[] = [];
  let alerts = 0;
  let open = false;
  let cooling = false;

  for (const check of checks) {
    const reading = READINGS[check];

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
          firedOn.push(reading.run);
        }
        readAt.push(reading.run);
      }
      open = true;
      cooling = false;
      low.clear();
    }
    if (reading?.high === false && (open || cooling)) {
      low.add(reading.run);
      if (open && low.size >= over) {
        told.push('station-alert.resolved');
        open = false;
        cooling = true;
      }
      cooling = cooling && low.size < over * 2;
    }
  }

  return { alerts, open, told, firedOn, readAt };
};

oracleProperty({
  id: 'insights-station-alerts',
  law: {
    statement:
      'An alert fires on the first high reading, resolves once as many different runs read low as its rule compares, and reopens on a high reading until twice as many did. A run counts once however often it is read. An alert whose rule is removed resolves at once and does not reopen. It names the run it fired on and that run’s task, and shows what it read when it fired or last reopened.',
    authority:
      "station-alert-state.aggregate.spec.ts: 'resolves only once the reading has stayed clear for as many further measured runs as it compares', 'counts a measured run once however often it is read', 'reopens the alert it last resolved when the station crosses again soon after, rather than firing another', 'fires a new alert once the station has stayed clear past its cooldown runs', and 'resolves at once an alert whose rule the station no longer sets, and fires anew if it comes back', 'fires an alert on the newest measured run whose reading meets a condition', and 'resolves with the task the alert fired on'.",
    limits:
      'Not a run that reads high and later low, which no source decides. Not edited thresholds, several rules, or how a reading is measured.',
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

    checks.forEach((check, index) => {
      const reading = READINGS[check];

      state = state.check(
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
          return AlertId.of(`alert_${ids}`);
        },
      );
    });

    observe('alerts', {
      alerts: state.firings.length,
      open: state.open.length === 1,
      told: state.pullEvents().map((each) => each.kind),
      firedOn: state.firings.map((each) =>
        each.taskId.value === `task of ${each.runId.value}`
          ? each.runId.value
          : `${each.runId.value} for ${each.taskId.value}`,
      ),
      readAt: state.firings.map((each) => runRead(each.reading.value)),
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
      'While an alert is open, a reading that is high against an edited threshold judges the alert by it: the alert then shows the new threshold and that reading. A reading that is low leaves the threshold and the reading it shows as they were.',
    authority:
      "station-alert-state.aggregate.spec.ts: 'keeps an alert open, judged by the new threshold, when its threshold changes and the station still crosses it', 'resolves an alert once its edited threshold has stayed uncrossed long enough', and 'changes only the alerts it fired, resolved or re-judged'.",
    limits: 'Not a rule edited to compare another number of runs.',
  },
  owns: [
    'src/contexts/insights/domain/aggregates/station-alert-state.aggregate.ts#StationAlertState.check',
    'src/contexts/insights/domain/value-objects/alert-firing.vo.ts#AlertFiring.rejudged',
  ],
  histories: sequences(EDITED, 3).map((steps) => [
    'above 10, reads 15',
    ...steps,
  ]),
  label: (steps) => steps.join('; '),
  resolve: (steps) => steps,
  model: (steps) => {
    let shown = { threshold: 0, value: 0 };

    for (const { threshold, value } of steps.map(editedOf)) {
      if (value > threshold && threshold !== shown.threshold) {
        shown = { threshold, value };
      }
    }

    return shown;
  },
  driver: noting((steps, observe) => {
    let state = StationAlertState.start(STATION);

    steps.map(editedOf).forEach(({ threshold, value }, index) => {
      state = state.check(
        [
          {
            // Over more runs than are read, so that it stays open.
            rule: AlertRule.of({
              measure: 'failed_rate',
              above: threshold,
              over: 9,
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

    const open = firstOf(state.open);

    observe('shown', {
      threshold: open?.rule.threshold,
      value: open?.reading.value,
    });
  }),
  check: (_steps, observations, expected): Verdict =>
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
