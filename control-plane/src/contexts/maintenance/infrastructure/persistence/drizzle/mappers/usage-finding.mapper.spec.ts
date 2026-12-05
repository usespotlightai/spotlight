import type { UsageDetector } from '@maintenance/domain/value-objects/usage-detector';
import { UsageFinding } from '@maintenance/domain/value-objects/usage-finding.vo';
import {
  findingColumnOf,
  findingOfColumn,
} from '@maintenance/infrastructure/persistence/drizzle/mappers/usage-finding.mapper';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { describe, expect, it } from 'vitest';

const SUMMARY =
  'Review sent work from Implementation back on 3 tasks in the last 14 days';

const bounce = UsageFinding.of({
  detector: 'hand-off-bounce',
  stationId: StationId.of('station_build'),
  subject: 'station_review',
  summary: SUMMARY,
  proposal:
    'Agree on what work from Implementation must have before Review takes it',
  measure: { value: 3, threshold: 3, unit: 'tasks sent back', currency: null },
  runs: 3,
  tasks: 3,
  from: new Date('2026-11-20T10:00:00.000Z'),
  to: new Date('2026-11-25T10:00:00.000Z'),
  agentFingerprint: null,
  facts: [{ label: 'Sent back by', value: 'Review' }],
  examples: [
    {
      runId: RunId.of('run_1'),
      taskId: TaskId.of('task_1'),
      beganAt: new Date('2026-11-24T10:00:00.000Z'),
      note: '“The migration is missing.”',
      output: null,
      steps: [],
    },
  ],
  namedTasks: [],
});

const stored = (
  finding: unknown,
  detector: UsageDetector = 'hand-off-bounce',
) => ({
  detector,
  stationId: 'station_build',
  summary: SUMMARY,
  finding,
});

describe('a stored usage finding', () => {
  it('reads back what was written', () => {
    expect(
      findingOfColumn(stored(findingColumnOf(bounce))).equals(bounce),
    ).toBe(true);
  });

  it('reads back the failed tests of an example, and reads none from a finding stored before them', () => {
    const column = findingColumnOf(bounce);
    const [example] = column.examples;
    const withTests = {
      ...column,
      examples: [{ ...example, failedTests: ['test/db.test.ts > migrates'] }],
    };

    expect(findingOfColumn(stored(withTests)).examples[0].failedTests).toEqual([
      'test/db.test.ts > migrates',
    ]);
    expect(findingColumnOf(findingOfColumn(stored(withTests)))).toEqual(
      withTests,
    );
    expect(
      findingOfColumn(stored(column)).examples[0].failedTests,
    ).toBeUndefined();
    expect(() =>
      findingOfColumn(
        stored({ ...column, examples: [{ ...example, failedTests: [1] }] }),
      ),
    ).toThrow(InconsistentStateError);
    expect(() =>
      findingOfColumn(
        stored({ ...column, examples: [{ ...example, failedTests: [' '] }] }),
      ),
    ).toThrow(InconsistentStateError);
  });

  it('reads back its cause in the station config, and none from a finding stored before it', () => {
    for (const configCause of [
      { kind: 'prompt', quote: 'Run `npm test` three times.' },
      { kind: 'hand-back', note: 'Station config: drop the repeat.' },
    ] as const) {
      const finding = bounce.withConfigCause(configCause);
      const column = findingColumnOf(finding);

      expect(column.configCause).toEqual(configCause);
      expect(findingOfColumn(stored(column)).equals(finding)).toBe(true);
    }
    expect(findingColumnOf(bounce)).not.toHaveProperty('configCause');
    expect(findingOfColumn(stored(findingColumnOf(bounce))).configCause).toBe(
      null,
    );
    for (const configCause of [
      { kind: 'prompt' },
      { kind: 'other', note: 'x' },
      { kind: 'hand-back', note: ' ' },
    ]) {
      expect(() =>
        findingOfColumn(stored({ ...findingColumnOf(bounce), configCause })),
      ).toThrow(InconsistentStateError);
    }
  });

  it('is inconsistent, not a type error, when its shape is broken', () => {
    const column = findingColumnOf(bounce);
    const { subject: _subject, ...withoutSubject } = column;
    const { measure: _measure, ...withoutMeasure } = column;

    for (const broken of [
      null,
      [],
      'finding',
      withoutSubject,
      withoutMeasure,
      { ...column, from: 'not a date' },
      { ...column, examples: [{ runId: 'run_1' }] },
    ]) {
      expect(() => findingOfColumn(stored(broken))).toThrow(
        InconsistentStateError,
      );
    }
  });

  it('is inconsistent when it breaks a rule of its finding', () => {
    expect(() =>
      findingOfColumn(stored({ ...findingColumnOf(bounce), subject: null })),
    ).toThrow(InconsistentStateError);
    expect(() =>
      findingOfColumn(
        stored({ ...findingColumnOf(bounce), subject: 'station_build' }),
      ),
    ).toThrow(InconsistentStateError);
    expect(() =>
      findingOfColumn(stored(findingColumnOf(bounce), 'cost-outlier')),
    ).toThrow(InconsistentStateError);
    expect(() =>
      findingOfColumn(
        stored({
          ...findingColumnOf(bounce),
          examples: [{ runId: '', taskId: 'task_1', note: 'x' }],
        }),
      ),
    ).toThrow(InconsistentStateError);
  });
});
