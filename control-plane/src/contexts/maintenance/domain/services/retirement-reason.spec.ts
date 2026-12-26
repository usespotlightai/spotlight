import { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import { InvalidPatternError } from '@maintenance/domain/exceptions/invalid-pattern.error';
import { retirementReasonOf } from '@maintenance/domain/services/retirement-reason';
import { ineffectiveMemoryFinding } from '@maintenance/domain/services/usage-detectors/ineffective-memory';
import { CorrectedRuns } from '@maintenance/domain/value-objects/corrected-runs.vo';
import { CorrectionId } from '@maintenance/domain/value-objects/correction-id.vo';
import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import type { UsageRun } from '@maintenance/domain/value-objects/usage-run';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-11-29T12:00:00.000Z');

const run = (
  index: number,
  succeeded: boolean,
  reached: boolean,
): UsageRun => ({
  runId: RunId.of(`run_${String(index).padStart(2, '0')}`),
  taskId: TaskId.of(`task_${index % 3}`),
  beganAt: new Date(NOW.getTime() - (40 - index) * 60_000),
  succeeded,
  cost: null,
  tokens: { input: null, output: null, cacheRead: null, cacheWrite: null },
  context: null,
  model: null,
  effort: null,
  agentFingerprint: null,
  skills: [],
  skillsRead: [],
  tools: [],
  toolsUsed: [],
  memories: { briefed: reached ? ['memory_pnpm'] : [], duringRun: [] },
});

const place = {
  id: PatternId.of('pattern_1'),
  workspaceId: WorkspaceId.of('ws_1'),
  teamId: TeamId.of('team_1'),
  lineId: LineId.of('line_1'),
};

describe('the reason to retire a memory with no effect', () => {
  it('says what the runs show and how the memory reached them', () => {
    const finding = ineffectiveMemoryFinding({
      station: { id: StationId.of('station_build'), name: 'Implementation' },
      memory: {
        id: 'memory_pnpm',
        key: 'delivery/implementation/pnpm-in-web',
        body: 'Use pnpm, not npm.',
        standing: true,
        standingSince: new Date(NOW.getTime() - 24 * 60 * 60 * 1000),
      },
      runs: Array.from({ length: 40 }, (_, index) =>
        run(index, index >= 20 && index % 2 === 0, index < 20),
      ),
      before: [],
      corrected: CorrectedRuns.NONE,
    });

    if (!finding) {
      throw new Error('the memory helps');
    }

    expect(
      retirementReasonOf(
        Pattern.ofFinding({ ...place, finding, now: NOW, surfaces: true }),
      ),
    ).toBe(
      'delivery/implementation/pnpm-in-web does not help runs at Implementation. Briefed: In 20 of the last 40 runs. Read during the run: In 0 of the last 40 runs.',
    );
  });

  it('is given only for a pattern about a memory', () => {
    const corrected = Pattern.ofCorrection({
      ...place,
      key: 'missing-null-check',
      summary: 'Agents forget the null check',
      type: 'codebase',
      member: {
        correctionId: CorrectionId.of('corr_1'),
        taskId: TaskId.of('task_1'),
        stationId: StationId.of('station_build'),
        at: NOW,
        by: 'person' as const,
        revert: false,
      },
      surfaces: false,
    });

    expect(() => retirementReasonOf(corrected)).toThrow(InvalidPatternError);
  });
});
