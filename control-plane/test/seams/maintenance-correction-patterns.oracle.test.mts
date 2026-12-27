// When a pattern from corrections is shown to the team, and what is left of it as tasks are deleted.
//
//   three corrections on two tasks in 14 days  // → shown
//   then one of the two tasks is deleted       // → still shown, and it counts only what is left
import {
  Pattern,
  type PatternMember,
} from '@maintenance/domain/aggregates/pattern.aggregate';
import { CorrectionId } from '@maintenance/domain/value-objects/correction-id.vo';
import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, sequences } from './histories';

const DAY_MS = 24 * 60 * 60_000;
const NOW = new Date('2026-11-20T10:00:00.000Z');

const CORRECTIONS = {
  'on a': { task: 'a', daysAgo: 0, by: 'person' },
  'on b': { task: 'b', daysAgo: 0, by: 'person' },
  'on b, 14 days ago': { task: 'b', daysAgo: 14, by: 'person' },
  'on b, 15 days ago': { task: 'b', daysAgo: 15, by: 'person' },
  'on c, by an agent': { task: 'c', daysAgo: 0, by: 'agent' },
} as const satisfies Record<
  string,
  {
    readonly task: string;
    readonly daysAgo: number;
    readonly by: PatternMember['by'];
  }
>;
const DELETIONS = { 'a deleted': 'a', 'b deleted': 'b' } as const;

type Correction = keyof typeof CORRECTIONS;
type Step = Correction | keyof typeof DELETIONS;

const CORRECTION_NAMES = [
  'on a',
  'on b',
  'on b, 14 days ago',
  'on b, 15 days ago',
  'on c, by an agent',
] as const satisfies readonly Correction[];
const STEPS = [
  ...CORRECTION_NAMES,
  'a deleted',
  'b deleted',
] as const satisfies readonly Step[];

const deletedBy = (step: Step): string | null =>
  step === 'a deleted' || step === 'b deleted' ? DELETIONS[step] : null;

const memberOf = (name: Correction, index: number): PatternMember => ({
  correctionId: CorrectionId.of(`corr_${index}`),
  taskId: TaskId.of(CORRECTIONS[name].task),
  stationId: StationId.of('station_build'),
  at: new Date(NOW.getTime() - CORRECTIONS[name].daysAgo * DAY_MS),
  by: CORRECTIONS[name].by,
  revert: false,
});

interface History {
  readonly first: Correction;
  readonly steps: readonly Step[];
  readonly surfaces: boolean;
}

const tasksIn = (names: readonly Correction[]): number =>
  new Set(names.map((name) => CORRECTIONS[name].task)).size;

oracleProperty({
  id: 'maintenance-correction-patterns',
  law: {
    statement:
      'A pattern is shown once three corrections on two tasks were made within 14 days of the one that joins, unless its line shows none. Deleting a task takes its corrections away, and it stays shown while one is left. Its rank grows with the corrections and the tasks of the last 14 days, and an agent’s correction counts half in it.',
    authority:
      "pattern.aggregate.spec.ts: 'watches until 3 corrections on 2 tasks within 14 days', 'keeps watching on a line that does not surface patterns', 'ranks by how far its recent corrections and tasks are past what surfaces it' and 'ranks an agent’s correction below a person’s, though both count toward surfacing'. The generated test it replaces: 'forgets a deleted task and keeps its tallies and rank true to what remains'.",
    limits:
      'A pattern nobody filed or dismissed. A deletion does not take back that it was shown: the spec says only what it counts.',
  },
  owns: [
    'src/contexts/maintenance/domain/aggregates/pattern.aggregate.ts#Pattern.joined',
    'src/contexts/maintenance/domain/aggregates/pattern.aggregate.ts#Pattern.forgot',
    'src/contexts/maintenance/domain/aggregates/pattern.aggregate.ts#Pattern.rank',
    'src/contexts/maintenance/domain/aggregates/pattern.aggregate.ts#Pattern.recentMembers',
    'src/contexts/maintenance/domain/aggregates/pattern.aggregate.ts#Pattern.surfacedWhenReady',
    'src/contexts/maintenance/domain/aggregates/pattern.aggregate.ts#tallyOf',
    'src/contexts/maintenance/domain/aggregates/pattern.aggregate.ts#readyBy',
  ],
  histories: CORRECTION_NAMES.flatMap((first) => [
    ...sequences(STEPS, 4).map((steps) => ({ first, steps, surfaces: true })),
    ...sequences(STEPS, 2).map((steps) => ({ first, steps, surfaces: false })),
  ]),
  label: ({ first, steps, surfaces }) =>
    `${[first, ...steps].join('; ')}${surfaces ? '' : ', on a line that shows none'}`,
  resolve: (history: History) => history,
  model: ({ first, steps, surfaces }) => {
    let members: readonly Correction[] = [first];
    let shown = 0;

    for (const step of steps) {
      const deleted = deletedBy(step);

      if (deleted !== null) {
        members = members.filter((name) => CORRECTIONS[name].task !== deleted);
      } else if (step !== 'a deleted' && step !== 'b deleted') {
        members = [...members, step];

        const since = CORRECTIONS[step].daysAgo + 14;
        const recent = members.filter(
          (name) => CORRECTIONS[name].daysAgo <= since,
        );

        if (surfaces && recent.length >= 3 && tasksIn(recent) >= 2) {
          shown = 1;
        }
      }
      if (members.length === 0) {
        return { gone: true, shown };
      }
    }

    const recent = members.filter((name) => CORRECTIONS[name].daysAgo <= 14);
    const weight = recent.reduce(
      (sum, name) => sum + (CORRECTIONS[name].by === 'agent' ? 0.5 : 1),
      0,
    );

    return {
      gone: false,
      shown,
      state: shown ? 'surfaced' : 'watching',
      seen: members.length,
      tasks: tasksIn(members),
      recent: recent.length,
      rank: ((weight / 3) * (tasksIn(recent) / 2)).toFixed(6),
    };
  },
  driver: noting(({ first, steps, surfaces }, observe) => {
    let pattern = Pattern.ofCorrection({
      id: PatternId.of('pattern_1'),
      workspaceId: WorkspaceId.of('ws_1'),
      teamId: TeamId.of('team_1'),
      lineId: LineId.of('line_1'),
      key: 'missing-null-check',
      summary: 'Agents forget the null check',
      type: 'codebase',
      member: memberOf(first, 0),
      surfaces,
    });

    for (const [index, step] of steps.entries()) {
      if (pattern.isWithdrawn) {
        break;
      }

      const deleted = deletedBy(step);

      if (deleted !== null) {
        pattern = pattern.forgot(TaskId.of(deleted), NOW);
      } else if (step !== 'a deleted' && step !== 'b deleted') {
        pattern = pattern.joined(memberOf(step, index + 1), surfaces);
      }
    }

    const shown = pattern
      .pullEvents()
      .filter((each) => each.kind === 'pattern.surfaced').length;

    observe(
      'pattern',
      pattern.isWithdrawn
        ? { gone: true, shown }
        : {
            gone: false,
            shown,
            state: pattern.state,
            seen: pattern.tally.seen,
            tasks: pattern.tally.tasks,
            recent: pattern.recentTally(NOW).seen,
            rank: pattern.rank(NOW).toFixed(6),
          },
    );
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'pattern',
      'shown at three on two tasks',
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
      name: 'nothing is told',
      law: 'shown at three on two tasks',
      history: { enumerated: 0 },
      corrupt: saying('pattern', 'nothing'),
    },
  ],
});
