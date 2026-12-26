// Which patterns Spotlight calls possibly addressed: their mistake may have been fixed in place, so filing them may be no use.
//
//   corrected on one task, it merges, then three other tasks merge    // → possibly addressed
//   the same, but only two others, or one of them twice               // → not
//   it is corrected again after its merge                             // → not, until it merges again
//   corrected on two tasks                                            // → never
import type { WorkPort } from '@maintenance/application/ports/work.port';
import { addressedOf } from '@maintenance/application/services/addressed-patterns';
import { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import { CorrectionId } from '@maintenance/domain/value-objects/correction-id.vo';
import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, sequences } from './histories';

// ---- What happens after the first correction of task A ----

const EVENTS = [
  'A is corrected',
  'B is corrected',
  'A merges',
  'C merges',
  'D merges',
  'E merges',
] as const;

type Event = (typeof EVENTS)[number];

interface History {
  readonly events: readonly Event[];
  // The place of the event that comes at the very moment of the one before it, if any.
  readonly atOnce: number | null;
  // Where task D ran. All others ran at the station of the first correction.
  readonly d: 'at that station' | 'elsewhere' | 'where A is corrected later';
}

const HISTORIES: readonly History[] = sequences(EVENTS, 5).flatMap((later) => [
  ...[null, 1, 2].flatMap((atOnce): History[] =>
    atOnce !== null &&
    (atOnce > later.length ||
      // Of two merges of A at one moment, either may be the one it names.
      (later[atOnce - 1] === 'A merges' && later[atOnce - 2] === 'A merges'))
      ? []
      : [
          {
            events: ['A is corrected', ...later],
            atOnce,
            d: 'at that station',
          },
        ],
  ),
  // Only with all three tasks can the station of D decide.
  ...((['C merges', 'D merges', 'E merges'] as const).every((each) =>
    later.includes(each),
  )
    ? (['elsewhere', 'where A is corrected later'] as const).map((d) => ({
        events: ['A is corrected' as const, ...later],
        atOnce: null,
        d,
      }))
    : []),
]);

interface Addressed {
  readonly corrections: number;
  // The pull request that may have fixed it, by the place of its merge.
  readonly by: number;
  readonly tasksSince: number;
}

// ---- The model ----

const minutesOf = ({ events, atOnce }: History): readonly number[] =>
  events.map((_, at) => (atOnce !== null && at >= atOnce ? at - 1 : at));

const expectedOf = (history: History): Addressed | null => {
  const { events } = history;
  const minutes = minutesOf(history);
  const corrected = events.lastIndexOf('A is corrected');
  const by = events.findIndex(
    (each, at) => each === 'A merges' && minutes[at] > minutes[corrected],
  );

  if (events.includes('B is corrected') || by === -1) {
    return null;
  }

  const ranThere =
    history.d === 'at that station' ||
    (history.d === 'where A is corrected later' && corrected > 0);

  const since = new Set(
    events.filter(
      (each, at) =>
        ['C merges', 'D merges', 'E merges'].includes(each) &&
        (each !== 'D merges' || ranThere) &&
        minutes[at] > minutes[by],
    ),
  );

  return since.size === 3
    ? {
        corrections: events.filter((each) => each === 'A is corrected').length,
        by,
        tasksSince: 3,
      }
    : null;
};

// ---- The driver ----

const START = Date.parse('2026-12-24T10:00:00.000Z');

const pullRequestOf = (at: number): string =>
  `https://github.com/acme/api/pull/${at + 1}`;

const addressed = async (history: History): Promise<Addressed | null> => {
  const minutes = minutesOf(history);
  const timeOf = (at: number) => new Date(START + minutes[at] * 60_000);
  const taskOf = (event: Event) => TaskId.of(`task_${event.slice(0, 1)}`);
  // The latest first, so that no order is a promise.
  const merged = history.events
    .flatMap((event, at) =>
      event.endsWith('merges')
        ? [
            {
              taskId: taskOf(event),
              url: pullRequestOf(at),
              mergedAt: timeOf(at),
            },
          ]
        : [],
    )
    .reverse();
  const [first, ...rest] = history.events.flatMap((event, at) =>
    event.endsWith('corrected')
      ? [
          {
            correctionId: CorrectionId.of(`correction_${at}`),
            taskId: taskOf(event),
            stationId: StationId.of(
              history.d === 'where A is corrected later' && at > 0
                ? 'station_review'
                : 'station_build',
            ),
            at: timeOf(at),
            by: 'person' as const,
            revert: false,
          },
        ]
      : [],
  );
  const pattern = rest.reduce(
    (each, member) => each.joined(member, false),
    Pattern.ofCorrection({
      id: PatternId.of('pattern_1'),
      workspaceId: WorkspaceId.of('ws_1'),
      teamId: TeamId.of('team_1'),
      lineId: LineId.of('line_1'),
      key: 'slow-migration-tests',
      summary: 'Slow migration tests time out under load',
      type: 'codebase',
      member: first,
      surfaces: false,
    }),
  );
  const ranAt = (taskId: TaskId): string =>
    taskId.value === 'task_D' && history.d !== 'at that station'
      ? 'station_review'
      : 'station_build';
  const found = await addressedOf(
    partial<WorkPort>({
      mergedPullRequests: async (taskIds) =>
        merged.filter((each) => taskIds.some((id) => id.equals(each.taskId))),
      // Each task once, at its first merge after that time.
      tasksMergedAt: async (stationIds, since) =>
        merged.filter(
          ({ taskId, mergedAt }) =>
            stationIds.some((each) => each.value === ranAt(taskId)) &&
            mergedAt.getTime() > since.getTime() &&
            !merged.some(
              (other) =>
                other.taskId.equals(taskId) &&
                other.mergedAt.getTime() > since.getTime() &&
                other.mergedAt.getTime() < mergedAt.getTime(),
            ),
        ),
    }),
    pattern,
  );

  return (
    found && {
      corrections: found.corrections,
      by: history.events.findIndex(
        (_, at) => pullRequestOf(at) === found.pullRequest,
      ),
      tasksSince: found.tasksSince,
    }
  );
};

oracleProperty({
  id: 'maintenance-addressed-patterns',
  law: {
    statement:
      'Spotlight calls a pattern possibly addressed only when all its corrections are on one task, a pull request of that task merged after the last of them, and at least three other tasks that ran at any station where it was corrected merged after that. It names the first such pull request, how many corrections it may have fixed and how many tasks merged since. A task that merges twice counts once, and what merges at the very moment of the correction or of the fix does not count as after it.',
    authority:
      "ADDRESSED_AFTER_TASKS: 'Three clean tasks are the same bar in the other direction'. addressed-corrections.spec.ts: 'counts only tasks that merged after the fix, each once', 'is not addressed while its task has not merged after the last correction' and 'is never addressed when two tasks made the same mistake, however much merged since'.",
    limits:
      'At most five events after the first correction, so never more than three other tasks, and never two merges of the first task at one moment. Which tasks merged at a station is Work’s to say. That a pattern filed already is not looked at is in addressed-corrections.spec.ts.',
  },
  owns: [
    'src/contexts/maintenance/domain/services/addressed-corrections.ts#addressedCorrectionsOf',
    'src/contexts/maintenance/domain/services/addressed-corrections.ts#fixingMergeOf',
    'src/contexts/maintenance/domain/services/addressed-corrections.ts#taskOf',
    'src/contexts/maintenance/application/services/addressed-patterns.ts#addressedAfter',
    'src/contexts/maintenance/application/services/addressed-patterns.ts#addressedOf',
    'src/contexts/maintenance/application/services/addressed-patterns.ts#addressedOfEach',
  ],
  histories: HISTORIES,
  label: ({ events, atOnce, d }) =>
    `${events.map((each, at) => (at === atOnce ? `at once ${each}` : each)).join('; ')}; D ran ${d}`,
  model: expectedOf,
  driver: noting(async (history, observe) => {
    observe('addressed', await addressed(history));
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'addressed',
      'addressed only when enough merged since without the mistake',
      seen(observations, 'addressed'),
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
      name: 'a pattern whose task never merged is addressed',
      law: 'addressed only when enough merged since without the mistake',
      history: { enumerated: 0 },
      corrupt: saying('addressed', { corrections: 1, by: 0, tasksSince: 3 }),
    },
  ],
});
