// What happens to a pattern from usage as its station is measured again and again.
//
//   dismissed; measured the same       // → stays dismissed
//   dismissed; twice its threshold now // → shown again
import { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import { UsageFinding } from '@maintenance/domain/value-objects/usage-finding.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, sequences } from './histories';

const DAY_MS = 24 * 60 * 60_000;
const NOW = new Date('2026-11-20T10:00:00.000Z');
const at = (days: number): Date => new Date(NOW.getTime() + days * DAY_MS);

const THRESHOLD = 0.64;

const findingOf = (value: number, from: number, to: number): UsageFinding =>
  UsageFinding.of({
    detector: 'cost-outlier',
    stationId: StationId.of('station_build'),
    subject: null,
    proposal: null,
    summary: 'Implementation costs more per successful run than its baseline',
    measure: {
      value,
      threshold: THRESHOLD,
      unit: 'USD per successful run',
      currency: 'USD',
    },
    runs: 10,
    tasks: 4,
    from: at(from),
    to: at(to),
    agentFingerprint: 'config_found',
    facts: [{ label: 'Cost per successful run', value: '$0.84' }],
    examples: [
      {
        runId: RunId.of('run_1'),
        taskId: TaskId.of('task_1'),
        beganAt: at(-1),
        note: '$2.10, accepted',
        output: null,
        steps: [],
      },
    ],
    namedTasks: [],
  });

const FIRST = { value: 0.84, from: -3, to: 0 };

// What a measurement finds. Early: its runs began before the pattern was first seen.
const MEASURED = {
  'the same': FIRST,
  'just under twice': { value: 1.27, from: 0.5, to: 1 },
  twice: { value: 1.28, from: 0.5, to: 1 },
  'twice, early': { value: 1.28, from: -3, to: 1 },
  nothing: null,
} as const;

type Measured = keyof typeof MEASURED;

// The time that passes: 30 days end a wait for a finding that is gone, and 90 a dismissal.
const PASSED_MS = {
  'just under 30 days': 30 * DAY_MS - 1,
  '30 days': 30 * DAY_MS,
  'just under 90 days': 90 * DAY_MS - 1,
  '90 days': 90 * DAY_MS,
} as const;

type Passed = keyof typeof PASSED_MS;
type Step = Measured | 'dismissed' | 'filed' | Passed;

const isPassed = (step: Step): step is Passed => step in PASSED_MS;

const STEPS = [
  'the same',
  'just under twice',
  'twice',
  'twice, early',
  'nothing',
  'dismissed',
  'filed',
  '90 days',
] as const satisfies readonly Step[];

const ALL_STEPS = [
  ...STEPS,
  'just under 30 days',
  '30 days',
  'just under 90 days',
] as const satisfies readonly Step[];

interface History {
  readonly start: 'watching' | 'surfaced';
  readonly steps: readonly Step[];
  readonly surfaces: boolean;
}

type State = 'watching' | 'surfaced' | 'filed' | 'dismissed' | 'gone';

oracleProperty({
  id: 'maintenance-usage-patterns',
  law: {
    statement:
      'A watched pattern is shown at the next finding, and gone when nothing is found 30 days or more after its last finding ended. Shown or filed, it keeps the latest finding and is not shown again. Dismissed, it is shown again only by a finding of twice its threshold on runs after the dismissal, or by any finding once 90 days passed. A line that shows none shows neither: the pattern keeps the latest finding and stays as it is. The same finding again changes nothing, unless it shows the pattern.',
    authority:
      "pattern.aggregate.spec.ts: 'keeps the latest finding while it waits for the team', 'comes back from a dismissal at twice its threshold on runs after it, or once the dismissal ends', 'surfaces with what the detector found, on a line that surfaces patterns' and 'is withdrawn while watching 30 days after the last run its finding saw'. pattern.aggregate.ts: DISMISSED_FOR_MS is 90 days and WITHDRAWN_UNSEEN_MS 30. The generated tests it replaces: 'measures the same finding again without a change or a second event' and 'never surfaces the same finding again after a dismissal, before the dismissal ends'.",
    limits:
      'The cost detector, filed to a task. Fixing and settling a pattern, and the detectors that come back at another measure, are in pattern.aggregate.spec.ts.',
  },
  owns: [
    'src/contexts/maintenance/domain/aggregates/pattern.aggregate.ts#Pattern.measured',
    'src/contexts/maintenance/domain/aggregates/pattern.aggregate.ts#Pattern.foundAgain',
    'src/contexts/maintenance/domain/aggregates/pattern.aggregate.ts#Pattern.comesBack',
    'src/contexts/maintenance/domain/aggregates/pattern.aggregate.ts#Pattern.dismissed',
    'src/contexts/maintenance/domain/aggregates/pattern.aggregate.ts#Pattern.dismissedAt',
  ],
  // Up to three of every step, and four where the only time that passes is 90 days.
  histories: (['watching', 'surfaced'] as const).flatMap((start) => [
    ...[true, false].flatMap((surfaces) =>
      sequences<Step>(ALL_STEPS, 3).map((steps) => ({
        start,
        steps,
        surfaces,
      })),
    ),
    ...sequences<Step>(STEPS, 4)
      .filter((steps) => steps.length === 4)
      .map((steps) => ({ start, steps, surfaces: true })),
  ]),
  label: ({ start, steps, surfaces }) =>
    `${[start, ...steps].join('; ')}${surfaces ? '' : ', on a line that shows none'}`,
  resolve: (history: History) => history,
  model: ({ start, steps, surfaces }) => {
    let state: State = start;
    let now = 0;
    let shown = start === 'surfaced' ? 1 : 0;
    let dismissedAt = 0;
    let finding: { value: number; from: number; to: number } = FIRST;

    for (const step of steps) {
      if (isPassed(step)) {
        now += PASSED_MS[step];
      } else if (step === 'filed') {
        state = state === 'surfaced' ? 'filed' : state;
      } else if (step === 'dismissed') {
        if (state === 'surfaced' || state === 'filed') {
          state = 'dismissed';
          dismissedAt = now;
        }
      } else if (state !== 'gone') {
        const found = MEASURED[step];

        if (found === null) {
          state =
            state === 'watching' && now - finding.to * DAY_MS >= 30 * DAY_MS
              ? 'gone'
              : state;
          continue;
        }

        finding = found;

        if (
          surfaces &&
          (state === 'watching' ||
            (state === 'dismissed' &&
              ((found.value >= 2 * THRESHOLD &&
                found.from * DAY_MS > dismissedAt) ||
                now - dismissedAt >= 90 * DAY_MS)))
        ) {
          state = 'surfaced';
          shown += 1;
        }
      }
    }

    return { state, shown, value: finding.value };
  },
  driver: noting(({ start, steps, surfaces }, observe) => {
    let passedMs = 0;
    let changedBySame = false;
    let last: (typeof MEASURED)[Measured] = FIRST;
    let pattern = Pattern.ofFinding({
      id: PatternId.of('pattern_usage'),
      workspaceId: WorkspaceId.of('ws_1'),
      teamId: TeamId.of('team_1'),
      lineId: LineId.of('line_1'),
      finding: findingOf(FIRST.value, FIRST.from, FIRST.to),
      now: NOW,
      surfaces: start === 'surfaced',
    });

    for (const step of steps) {
      const { state } = pattern;
      const now = new Date(NOW.getTime() + passedMs);

      if (pattern.isWithdrawn) {
        break;
      }

      if (isPassed(step)) {
        passedMs += PASSED_MS[step];
      } else if (step === 'filed') {
        if (state === 'surfaced') {
          pattern = pattern.filed(
            { kind: 'task', taskId: TaskId.of('task_fix') },
            now,
          );
        }
      } else if (step === 'dismissed') {
        if (state === 'surfaced' || state === 'filed') {
          pattern = pattern.dismissed(UserId.of('user_1'), now);
        }
      } else {
        const found = MEASURED[step];
        const finding = found && findingOf(found.value, found.from, found.to);
        const measured = pattern.measured(finding, now, surfaces);

        // The finding it has already changes nothing, unless it shows the pattern. Nor does any, once more at the same moment.
        changedBySame ||=
          (found !== null &&
            found === last &&
            measured.state === state &&
            measured !== pattern) ||
          (!measured.isWithdrawn &&
            measured.measured(finding, now, surfaces) !== measured);
        last = found ?? last;
        pattern = measured;
      }
    }

    const shown = pattern
      .pullEvents()
      .filter((each) => each.kind === 'pattern.surfaced').length;

    observe('changed by the same', changedBySame);
    observe('pattern', {
      state: pattern.isWithdrawn ? 'gone' : pattern.state,
      shown,
      value:
        pattern.evidence.source === 'usage'
          ? pattern.evidence.finding.measure.value
          : null,
    });
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'changed by the same',
      'the same again changes nothing',
      seen(observations, 'changed by the same'),
      false,
    ) ??
    differs(
      'pattern',
      'shown when it is news',
      seen(observations, 'pattern'),
      expected,
    ) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 0 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'the same finding changes it',
      law: 'the same again changes nothing',
      history: { enumerated: 0 },
      corrupt: saying('changed by the same', true),
    },
    {
      name: 'nothing is told',
      law: 'shown when it is news',
      history: { enumerated: 0 },
      corrupt: saying('pattern', 'nothing'),
    },
  ],
});
