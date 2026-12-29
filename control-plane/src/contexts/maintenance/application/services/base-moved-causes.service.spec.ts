import type { CorrectedAt } from '@maintenance/application/ports/pushes-on-base.port';
import type { TaskBranch } from '@maintenance/application/ports/work.port';
import { BaseMovedCauses } from '@maintenance/application/services/base-moved-causes.service';
import type { RepositoryPushes } from '@maintenance/domain/services/outside-cause';
import type { CorrectionSource } from '@maintenance/domain/value-objects/correction-source';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const API = Repository.of('acme/api');

const RUN = RunId.of('run_1');

const TASK = {
  id: TaskId.of('task_1'),
  workspaceId: WorkspaceId.of('ws_1'),
  teamId: TeamId.of('team_1'),
  lineId: LineId.of('line_1'),
  title: 'Add the alert note',
  finishedAt: null,
  pullRequests: [
    { url: 'https://github.com/acme/api/pull/7', merged: true, closed: true },
  ],
};

const STARTED = new Date(Date.UTC(2026, 11, 12, 1, 5));

const SENT_BACK = new Date(Date.UTC(2026, 11, 12, 8, 23));

const asking = (heads: { started: string | null; ended: string }[]) => {
  const asked: { heads: readonly string[]; at: CorrectedAt }[] = [];
  const causes = new BaseMovedCauses(
    {
      branchOf: async () => null,
      producingRuns: async () => [
        {
          runId: RUN,
          lineId: TASK.lineId,
          stationId: StationId.of('station_1'),
          orderedAt: STARTED,
          heads: heads.map((each) => ({ folder: 'api', ...each })),
          changed: [],
          pullRequestWrites: [],
        },
      ],
    },
    {
      of: async (_workspace, _pullRequests, asking, at) => {
        asked.push({ heads: asking, at });
        return [];
      },
      onBranch: async () => {
        throw new Error('A task with a pull request is read on it');
      },
    },
  );

  return {
    asked,
    of: (source: CorrectionSource) =>
      causes.of(TASK, { runId: RUN, at: SENT_BACK, source }),
  };
};

describe('BaseMovedCauses', () => {
  it('reads a send-back made on Spotlight’s clock as a length of time after its run started, so a clock that differs from GitHub’s changes nothing (R11-P3-30)', async () => {
    const reading = asking([{ started: 'abc1234', ended: 'def5678' }]);

    await reading.of('sent-back');
    await reading.of('agent-review');
    await reading.of('review-comment');

    expect(reading.asked.map((each) => each.at)).toEqual([
      { afterRunStartMs: SENT_BACK.getTime() - STARTED.getTime() },
      { afterRunStartMs: SENT_BACK.getTime() - STARTED.getTime() },
      { onGitHub: SENT_BACK },
    ]);
  });

  it('asks commit order only of the heads the run moved, since one it left as found was pushed before it started (R11-P3-30)', async () => {
    const asked: (readonly string[])[] = [];

    await new BaseMovedCauses(
      {
        branchOf: async () => null,
        producingRuns: async () => [
          {
            runId: RUN,
            lineId: TASK.lineId,
            stationId: StationId.of('station_1'),
            orderedAt: new Date(Date.UTC(2026, 11, 12, 1, 5)),
            heads: [
              { folder: 'api', started: 'abc1234', ended: 'def5678' },
              { folder: 'docs', started: 'fed4321', ended: 'fed4321' },
            ],
            changed: [],
            pullRequestWrites: [],
          },
        ],
      },
      {
        of: async (_workspace, _pullRequests, heads) => {
          asked.push(heads);
          return [];
        },
        onBranch: async () => [],
      },
    ).of(TASK, { runId: RUN, at: SENT_BACK, source: 'sent-back' });

    expect(asked).toEqual([['def5678']]);
  });

  describe('before the task has a pull request (R11-P3-58)', () => {
    const UNOPENED = { ...TASK, pullRequests: [] };

    const BRANCH = {
      name: 'feat/team-filter-task_1',
      base: null,
      repositories: ['acme/api'],
    };

    const onBranch = (
      branch: TaskBranch | null,
      answer: RepositoryPushes = { kind: 'gone', repository: API },
    ) => {
      const asked: { branch: TaskBranch; heads: readonly string[] }[] = [];
      const causes = new BaseMovedCauses(
        {
          branchOf: async () => branch,
          producingRuns: async () => [
            {
              runId: RUN,
              lineId: TASK.lineId,
              stationId: StationId.of('station_1'),
              orderedAt: STARTED,
              heads: [{ folder: 'api', started: 'abc1234', ended: 'def5678' }],
              changed: [],
              pullRequestWrites: [],
            },
          ],
        },
        {
          of: async () => {
            throw new Error(
              'A task with no pull request is read on its branch',
            );
          },
          onBranch: async (_workspace, asking, heads) => {
            asked.push({ branch: asking, heads });
            return [answer];
          },
        },
      );

      return {
        asked,
        of: () =>
          causes.of(UNOPENED, {
            runId: RUN,
            at: SENT_BACK,
            source: 'agent-review',
          }),
      };
    };

    const read = (baseMoved: boolean, repository = API): RepositoryPushes => ({
      kind: 'read',
      repository,
      pushes: [{ head: 'def5678', baseMoved }],
    });

    it('reads an agent review’s send-back on the task’s branch, so a conflict with work the base took after the push is the base’s', async () => {
      const reading = onBranch(BRANCH, read(true));

      expect(await reading.of()).toEqual({
        kind: 'read',
        cause: 'base-moved',
        repositories: { read: [API], refused: [] },
      });
      expect(reading.asked).toEqual([{ branch: BRANCH, heads: ['def5678'] }]);
    });

    it('leaves the send-back the run’s when the base took no work under the head, or GitHub no longer has the branch', async () => {
      expect(await onBranch(BRANCH, read(false)).of()).toMatchObject({
        kind: 'read',
        cause: null,
      });
      expect(
        await onBranch(BRANCH, { kind: 'gone', repository: API }).of(),
      ).toEqual({
        kind: 'read',
        cause: null,
        repositories: { read: [], refused: [] },
      });
    });

    it('reads again later when GitHub’s activity does not reach the push', async () => {
      expect(
        await onBranch(BRANCH, { kind: 'unknown', repository: API }).of(),
      ).toEqual({
        kind: 'unknown',
        repositories: { read: [API], refused: [] },
      });
    });

    it('leaves it the run’s when Spotlight never pushed the branch', async () => {
      const reading = onBranch({ ...BRANCH, repositories: [] });

      expect(await reading.of()).toMatchObject({ kind: 'read', cause: null });
      expect(reading.asked).toEqual([]);
      expect(await onBranch(null).of()).toMatchObject({
        kind: 'read',
        cause: null,
      });
    });
  });
});
