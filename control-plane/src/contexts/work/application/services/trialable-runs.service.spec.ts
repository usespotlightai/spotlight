import type { RunFacts } from '@runs/application/ports/run-facts.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { LineKey } from '@shared-kernel/domain/value-objects/line-key.vo';
import { LineName } from '@shared-kernel/domain/value-objects/line-name.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { StationKey } from '@shared-kernel/domain/value-objects/station-key.vo';
import { StationName } from '@shared-kernel/domain/value-objects/station-name.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import type {
  StationRunReaderPort,
  StationRunRow,
} from '@work/application/ports/station-run-reader.port';
import type { TaskRunFacts } from '@work/application/ports/trial-facts.port';
import { TrialableRuns } from '@work/application/services/trialable-runs.service';
import {
  lineMapOf,
  repositoryOf,
  stationOf,
} from '@work/domain/value-objects/line-map.fake-spec';
import { describe, expect, it } from 'vitest';

const BUILD = StationId.of('station_build');
const COMMIT = 'a'.repeat(40);

const station = (
  id: string,
  key: string,
  position: number,
  kind?: 'backlog' | 'completed',
) =>
  stationOf({
    id: StationId.of(id),
    key: StationKey.of(key),
    name: StationName.of(key),
    position,
    color: '#a3a8b0',
    ...(kind ? { kind } : {}),
  });

const lineWith = (...repositories: readonly string[]) =>
  lineMapOf({
    id: LineId.of('line_1'),
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TeamId.of('team_1'),
    key: LineKey.of('delivery'),
    name: LineName.of('Delivery'),
    repositories: repositories.map((each) => repositoryOf(Repository.of(each))),
    stations: [
      station('station_backlog', 'backlog', 0, 'backlog'),
      station(BUILD.value, 'build', 1),
      station('station_completed', 'completed', 2, 'completed'),
    ],
  });

const factsOf = (paths: readonly string[]): RunFacts =>
  partial<RunFacts>({
    runId: RunId.of('run_1'),
    workspaceId: WorkspaceId.of('ws_1'),
    ended: true,
    startedFrom: {
      archiveId: null,
      archiveRestoredFrom: null,
      at: new Date('2026-11-11T09:00:00.000Z'),
      checkouts: paths.map((path) => ({ path, commit: COMMIT })),
    },
  });

const RAN: TaskRunFacts = {
  runId: 'run_1',
  taskId: 'task_1',
  stationId: BUILD.value,
  briefed: true,
  reviewing: null,
  taskExists: true,
  noteKinds: ['passed'],
  notes: [],
  title: 'Drain the queue',
};

const summaryOf = async (
  facts: RunFacts,
  line: ReturnType<typeof lineWith> | null,
  ran: TaskRunFacts = RAN,
) => {
  const [summary] = await new TrialableRuns(
    { of: async () => [facts] },
    { ofTaskRuns: async () => new Map([[ran.runId, ran]]) },
    partial<StationRunReaderPort>({}),
    partial<LineMapsPort>({
      findByStation: async (station: StationId) =>
        station.equals(BUILD) ? line : null,
    }),
  ).summaries('ws_1', ['run_1']);

  return summary;
};

describe('TrialableRuns', () => {
  it('finds a run trialable when it checked out every repository the line has now', async () => {
    await expect(
      summaryOf(factsOf(['api', 'web']), lineWith('acme/api', 'acme/web')),
    ).resolves.toMatchObject({ untrialableReason: null, description: null });
  });

  it('leaves out a run that ran without a repository the line has now, such as one from before the line had any', async () => {
    await expect(
      summaryOf(factsOf([]), lineWith('acme/api')),
    ).resolves.toMatchObject({
      untrialableReason: 'repository-missing',
      description:
        'It ran without repository acme/api, which the line has now.',
    });
    await expect(
      summaryOf(factsOf(['api']), lineWith('acme/api', 'acme/web')),
    ).resolves.toMatchObject({ untrialableReason: 'repository-missing' });
  });

  it('leaves out a run that checked out a repository the line no longer has', async () => {
    await expect(
      summaryOf(factsOf(['api', 'web']), lineWith('acme/api')),
    ).resolves.toMatchObject({ untrialableReason: 'repository-gone' });
  });

  it('leaves out a run that asked a person and went on with their answer', async () => {
    await expect(
      summaryOf(factsOf(['api']), lineWith('acme/api'), {
        ...RAN,
        noteKinds: ['asked', 'passed'],
        notes: [
          { position: 0, kind: 'asked', ofTheRun: true, byAPerson: false },
          { position: 1, kind: 'answered', ofTheRun: false, byAPerson: true },
          { position: 2, kind: 'passed', ofTheRun: true, byAPerson: false },
        ],
      }),
    ).resolves.toMatchObject({
      untrialableReason: 'asked-a-person',
      sentBackOnly: true,
      replyToFirstAsk: 1,
    });
  });

  it('keeps a run that ended by handing its task to a person', async () => {
    await expect(
      summaryOf(factsOf(['api']), lineWith('acme/api'), {
        ...RAN,
        noteKinds: ['asked'],
      }),
    ).resolves.toMatchObject({ untrialableReason: null, sentBackOnly: false });
  });

  it('compares a review run only with the repository it reviewed', async () => {
    await expect(
      summaryOf(factsOf(['web']), lineWith('acme/api', 'acme/web'), {
        ...RAN,
        reviewing: 'acme/web',
      }),
    ).resolves.toMatchObject({ untrialableReason: null });
  });
});

describe('TrialableRuns.recentAt', () => {
  const endedRun = (
    runId: string,
    failure: StationRunRow['failure'],
  ): StationRunRow => ({
    runId,
    taskId: `task_of_${runId}`,
    title: `Task of ${runId}`,
    fingerprint: null,
    state: failure === null ? 'completed' : 'failed',
    failure,
    attempt: 1,
    harness: 'claude-code',
    startedAt: new Date('2026-12-10T09:00:00.000Z'),
    endedAt: new Date('2026-12-10T09:05:00.000Z'),
  });

  it('leaves out the runs that never got to their work, such as one GitHub refused a fetch for (R11-P3-1)', async () => {
    const recent = await new TrialableRuns(
      {
        of: async (ids: readonly RunId[]) =>
          ids.map((id) => ({ ...factsOf(['api']), runId: id })),
      },
      { ofTaskRuns: async () => new Map() },
      partial<StationRunReaderPort>({
        endedAt: async () => [
          endedRun('run_done', null),
          endedRun('run_exited', 'exited'),
          endedRun('run_unprepared', 'unprepared'),
          endedRun('run_unfetched', 'unfetched'),
          endedRun('run_unprovisioned', 'unprovisioned'),
        ],
      }),
      partial<LineMapsPort>({ findByStation: async () => null }),
    ).recentAt('ws_1', BUILD.value, 30);

    expect(recent.map((each) => each.runId)).toEqual([
      'run_done',
      'run_exited',
    ]);
  });
});
