import type {
  CorrectedTask,
  WorkPort,
} from '@maintenance/application/ports/work.port';
import { FixReplayAims } from '@maintenance/application/services/fix-replay-aims.service';
import type { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import {
  aFiledPattern,
  aSurfacedPattern,
} from '@maintenance/domain/aggregates/pattern.fake-spec';
import type { CorrectionRepository } from '@maintenance/domain/repositories/correction.repository';
import type { PatternRepository } from '@maintenance/domain/repositories/pattern.repository';
import { fixReplayAimOf } from '@maintenance/domain/services/fix-replay-aim';
import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-12-06T12:00:00.000Z');

const WORKSPACE = WorkspaceId.of('ws_1');

const aimsOf = (
  onLine: readonly Pattern[],
  pullRequests: Readonly<Record<string, readonly string[]>> = {},
) =>
  new FixReplayAims(
    partial<PatternRepository>({
      ofLine: async () => [...onLine],
      find: async (id: PatternId) =>
        onLine.find((each) => each.id.equals(id)) ?? null,
    }),
    partial<CorrectionRepository>({ find: async () => [] }),
    partial<WorkPort>({
      task: async (taskId: TaskId) =>
        partial<CorrectedTask>({
          pullRequests: (pullRequests[taskId.value] ?? []).map((url) => ({
            url,
            merged: false,
            closed: false,
          })),
        }),
    }),
    partial<ClockPort>({ now: () => NOW }),
  );

const ofPullRequest = (
  aims: FixReplayAims,
  pullRequest = 506,
  station = 'station_build',
) =>
  aims.ofPullRequest({
    workspaceId: WORKSPACE,
    lineId: LineId.of('line_1'),
    stationId: StationId.of(station),
    pullRequest,
  });

const PR_506 = 'https://github.com/acme/app/pull/506';

describe('FixReplayAims', () => {
  it('aims a check of a maintenance task’s pull request at that task’s pattern', async () => {
    const filed = aFiledPattern('pattern_1', NOW);
    const aims = aimsOf([filed], { fix_pattern_1: [PR_506] });

    expect(await ofPullRequest(aims)).not.toBeNull();
    expect(await ofPullRequest(aims)).toEqual(fixReplayAimOf(filed, NOW, []));
  });

  it('aims at none for another pull request, another station, or a pattern no task is fixing', async () => {
    const filed = aFiledPattern('pattern_1', NOW);
    const waiting = aSurfacedPattern('pattern_2', NOW);
    const aims = aimsOf([filed, waiting], { fix_pattern_1: [PR_506] });

    expect(await ofPullRequest(aims, 507)).toBeNull();
    expect(await ofPullRequest(aims, 506, 'station_review')).toBeNull();
  });

  it('aims at none when two patterns’ tasks opened a pull request of that number', async () => {
    const aims = aimsOf(
      [aFiledPattern('pattern_1', NOW), aFiledPattern('pattern_2', NOW)],
      {
        fix_pattern_1: [PR_506],
        fix_pattern_2: ['https://github.com/acme/other/pull/506'],
      },
    );

    expect(await ofPullRequest(aims)).toBeNull();
  });

  it('knows no pattern of another team', async () => {
    const aims = aimsOf([aFiledPattern('pattern_1', NOW)]);

    expect(
      await aims.ofPattern({
        workspaceId: WORKSPACE,
        teamId: TeamId.of('team_other'),
        patternId: PatternId.of('pattern_1'),
      }),
    ).toEqual({ kind: 'unknown' });
  });
});
