import { CanaryPatternReadings } from '@maintenance/application/services/canary-pattern-readings.service';
import type { PatternSignals } from '@maintenance/application/services/pattern-signals.service';
import type { Correction } from '@maintenance/domain/aggregates/correction.aggregate';
import type { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import type { CorrectionRepository } from '@maintenance/domain/repositories/correction.repository';
import type { PatternRepository } from '@maintenance/domain/repositories/pattern.repository';
import { CorrectionId } from '@maintenance/domain/value-objects/correction-id.vo';
import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it, vi } from 'vitest';

const WORKSPACE = WorkspaceId.of('ws_1');
const TEAM = TeamId.of('team_1');

const runs = ['run_1', 'run_2', 'run_3'].map((each) => ({
  runId: RunId.of(each),
  taskId: TaskId.of(`task_${each}`),
}));

const correctionOn = (runId: string, faultsItsRun = true) =>
  partial<Correction>({ runId: RunId.of(runId), faultsItsRun });

const readingsOf = (
  pattern: Partial<Pattern> | null,
  corrections: readonly Correction[] = [],
) => {
  const scored = vi.fn(async () => new Map([['run_1', true]]));

  return {
    readings: new CanaryPatternReadings(
      partial<PatternRepository>({
        find: async () => (pattern ? partial<Pattern>(pattern) : null),
      }),
      partial<CorrectionRepository>({ find: async () => [...corrections] }),
      partial<PatternSignals>({ scored }),
    ),
    scored,
  };
};

const read = (readings: CanaryPatternReadings, teamId = TEAM) =>
  readings.read({
    patternId: PatternId.of('pattern_1'),
    workspaceId: WORKSPACE,
    teamId,
    runs,
  });

const OF_CORRECTIONS = {
  workspaceId: WORKSPACE,
  teamId: TEAM,
  evidence: {
    source: 'corrections',
    members: [
      {
        correctionId: CorrectionId.of('correction_1'),
        taskId: TaskId.of('task_run_2'),
        stationId: partial({}),
        at: new Date(),
        by: 'person' as const,
        revert: false,
      },
    ],
    historyCheck: null,
  },
} as Partial<Pattern>;

describe('CanaryPatternReadings', () => {
  it('reads a pattern of corrections on whether one of its own corrections faults the run', async () => {
    const { readings, scored } = readingsOf(OF_CORRECTIONS, [
      correctionOn('run_2'),
      correctionOn('run_3', false),
    ]);

    expect(await read(readings)).toEqual({
      from: 'corrections',
      shown: new Map([
        ['run_1', false],
        ['run_2', true],
        ['run_3', false],
      ]),
    });
    expect(scored).not.toHaveBeenCalled();
  });

  it('reads nothing for a pattern of another workspace or team, or one that is gone', async () => {
    expect(await read(readingsOf(null).readings)).toBeNull();
    expect(
      await read(readingsOf(OF_CORRECTIONS).readings, TeamId.of('team_2')),
    ).toBeNull();
  });
});
