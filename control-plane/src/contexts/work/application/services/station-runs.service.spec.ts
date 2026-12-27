import { createHash } from 'node:crypto';

import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type {
  EndedRunRow,
  StationRunReaderPort,
  UnfinishedRunRow,
} from '@work/application/ports/station-run-reader.port';
import { StationRuns } from '@work/application/services/station-runs.service';
import { Dispatch } from '@work/domain/aggregates/dispatch.aggregate';
import type { DispatchRepository } from '@work/domain/repositories/dispatch.repository';
import { ChatId } from '@work/domain/value-objects/chat-id.vo';
import { runOrderOf } from '@work/domain/value-objects/dispatch-order.fake-spec';
import {
  StationConfig,
  type StationConfigParts,
} from '@work/domain/value-objects/station-config.vo';
import { TaskRevision } from '@work/domain/value-objects/task-revision.vo';
import { describe, expect, it, vi } from 'vitest';

const QUEUED = new Date('2026-09-30T09:00:00.000Z');
const STARTED = new Date('2026-09-30T09:02:00.000Z');
const ENDED = new Date('2026-09-30T09:10:00.000Z');

const row = (change: Partial<EndedRunRow> = {}): EndedRunRow => ({
  runId: 'run_1',
  workspaceId: 'ws_1',
  stationId: 'station_1',
  station: { teamId: 'team_1', lineId: 'line_1' },
  ordered: { teamId: 'team_1', lineId: 'line_1' },
  taskId: 'task_1',
  fingerprint: null,
  variantArm: null,
  earlier: ['completed'],
  harness: 'claude-code',
  config: null,
  repositories: [],
  queuedAt: QUEUED,
  startedAt: STARTED,
  endedAt: ENDED,
  queuedMs: 120_000,
  runningMs: 300_000,
  ...change,
});

const API = Repository.of('acme/api');
const WEB = Repository.of('acme/web');

const NO_DISPATCHES: DispatchRepository = {
  add: async () => {},
  save: async () => {},
  find: async () => null,
};

const HASH = {
  sha256: (text: string) => createHash('sha256').update(text).digest('hex'),
};

const silentLogger: LoggerPort = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
};

const readingOnly = (found: EndedRunRow): StationRunReaderPort =>
  partial<StationRunReaderPort>({
    endedRun: async () => found,
  });

const JUDGED_CONFIG: StationConfigParts = {
  prompt: 'Fix the bug',
  harness: 'codex',
  model: 'gpt-5',
  effort: null,
  profile: null,
  image: null,
  repositories: [{ name: 'acme/api', setup: null }],
  skills: [],
  tools: [],
  decisions: false,
  memories: false,
  memoryFiles: [],
  judge: { rubricHash: 'f'.repeat(64) },
};

describe('StationRuns.ended', () => {
  it('names the config without its judge by an agent fingerprint, so claims alone do not change it', async () => {
    const ended = (config: StationConfigParts) =>
      new StationRuns(
        readingOnly(row({ fingerprint: 'a'.repeat(64), config })),
        NO_DISPATCHES,
        HASH,
        silentLogger,
      ).ended('run_1');
    const { judge: _judge, ...unjudged } = JUDGED_CONFIG;

    const judged = await ended(JUDGED_CONFIG);
    const reclaimed = await ended({
      ...JUDGED_CONFIG,
      judge: { rubricHash: 'e'.repeat(64) },
    });
    const reprompted = await ended({ ...JUDGED_CONFIG, prompt: 'Fix it' });

    expect(judged?.agentFingerprint).toMatch(/^[0-9a-f]{64}$/);
    expect(reclaimed?.agentFingerprint).toBe(judged?.agentFingerprint);
    expect(reprompted?.agentFingerprint).not.toBe(judged?.agentFingerprint);
    expect(StationConfig.agentFingerprintOf(unjudged, HASH.sha256)).toBe(
      StationConfig.of(unjudged, HASH.sha256).fingerprint,
    );
  });

  it('gives no fingerprint to a run on its station’s variant, which does not speak for the station’s config', async () => {
    const ended = (variantArm: 'live' | 'variant') =>
      new StationRuns(
        readingOnly(
          row({
            fingerprint: 'a'.repeat(64),
            config: JUDGED_CONFIG,
            variantArm,
          }),
        ),
        NO_DISPATCHES,
        HASH,
        silentLogger,
      ).ended('run_1');

    expect(await ended('variant')).toMatchObject({
      fingerprint: null,
      agentFingerprint: null,
    });
    expect((await ended('live'))?.fingerprint).toBe('a'.repeat(64));
  });

  it('gives no agent fingerprint to a run without a config', async () => {
    const stations = new StationRuns(
      readingOnly(row()),
      NO_DISPATCHES,
      HASH,
      silentLogger,
    );

    expect((await stations.ended('run_1'))?.agentFingerprint).toBeNull();
  });

  it('names the harness, model, effort, profile, repositories and skills the run was configured with', async () => {
    const stations = new StationRuns(
      readingOnly(
        row({
          config: {
            prompt: null,
            harness: 'codex',
            model: 'gpt-5',
            effort: 'high',
            profile: { key: 'careful', settings: {} },
            image: null,
            repositories: [
              { name: 'api', setup: null },
              { name: 'web', setup: 'npm ci' },
            ],
            skills: [
              { key: 'grafana', hash: 'd'.repeat(64) },
              { key: 'our-migrations', hash: 'e'.repeat(64) },
            ],
            tools: [],
            decisions: false,
            memories: false,
            memoryFiles: [],
          },
          repositories: [API, WEB],
        }),
      ),
      NO_DISPATCHES,
      HASH,
      silentLogger,
    );

    expect(await stations.ended('run_1')).toEqual({
      runId: 'run_1',
      workspaceId: 'ws_1',
      teamId: 'team_1',
      lineId: 'line_1',
      stationId: 'station_1',
      taskId: 'task_1',
      fingerprint: null,
      agentFingerprint: null,
      runNumber: 2,
      harness: 'codex',
      model: 'gpt-5',
      effort: 'high',
      profileKey: 'careful',
      repositories: [API, WEB],
      skills: ['grafana', 'our-migrations'],
      queuedAt: QUEUED,
      startedAt: STARTED,
      endedAt: ENDED,
      queuedMs: 120_000,
      runningMs: 300_000,
    });
  });

  it('falls back on the harness the run ran on when it recorded no config', async () => {
    const stations = new StationRuns(
      readingOnly(row()),
      NO_DISPATCHES,
      HASH,
      silentLogger,
    );

    expect(await stations.ended('run_1')).toMatchObject({
      harness: 'claude-code',
      model: null,
      effort: null,
      profileKey: null,
      repositories: [],
      skills: [],
    });
  });

  it('names the repositories its dispatch checked out in full, not as its station config names them', async () => {
    const stations = new StationRuns(
      readingOnly(
        row({
          config: {
            prompt: null,
            harness: 'claude-code',
            model: null,
            effort: null,
            profile: null,
            image: null,
            repositories: [
              { name: 'api', setup: null },
              { name: 'web', setup: null },
            ],
            skills: [],
            tools: [],
            decisions: false,
            memories: false,
            memoryFiles: [],
          },
          repositories: [WEB],
        }),
      ),
      NO_DISPATCHES,
      HASH,
      silentLogger,
    );

    expect(
      (await stations.ended('run_1'))?.repositories.map((each) => each.value),
    ).toEqual(['acme/web']);
  });
});

describe('StationRuns.ended, of a run whose team and line are asked for', () => {
  const ended = async (change: Partial<EndedRunRow>) => {
    const warn = vi.fn();
    const run = await new StationRuns(
      readingOnly(row(change)),
      NO_DISPATCHES,
      HASH,
      { ...silentLogger, warn },
    ).ended('run_1');

    return { run, warn };
  };
  const ordered = { teamId: 'team_then', lineId: 'line_then' };

  it('names those its station has now, whatever it was ordered with', async () => {
    for (const each of [ordered, { teamId: null, lineId: null }]) {
      const { run, warn } = await ended({ ordered: each });

      expect(run).toMatchObject({ teamId: 'team_1', lineId: 'line_1' });
      expect(warn).not.toHaveBeenCalled();
    }
  });

  it('names those it was ordered with once its station is deleted', async () => {
    const { run, warn } = await ended({ station: null, ordered });

    expect(run).toMatchObject({ ...ordered, stationId: 'station_1' });
    expect(warn).not.toHaveBeenCalled();
  });

  it.each([
    { ...ordered, teamId: null },
    { ...ordered, lineId: null },
  ])(
    'tells of no run, with a warning, when its station is deleted and it was ordered with $teamId and $lineId',
    async (each) => {
      const { run, warn } = await ended({ station: null, ordered: each });

      expect(run).toBeNull();
      expect(warn).toHaveBeenCalledExactlyOnceWith(
        { runId: 'run_1', stationId: 'station_1' },
        expect.stringContaining('its station is deleted'),
      );
    },
  );
});

const unfinishedRow = (
  runId: string,
  change: Partial<UnfinishedRunRow> = {},
): UnfinishedRunRow => ({
  runId,
  lineId: 'line_1',
  stationId: 'station_1',
  taskId: 'task_1',
  openedBy: 'user_ada',
  harness: 'claude-code',
  config: null,
  progress: 'queued',
  queuedAt: QUEUED,
  startedAt: null,
  ...change,
});

describe('StationRuns.unfinished', () => {
  it('gives each unfinished run its progress, and leaves out runs that wait for a person', async () => {
    const stations = new StationRuns(
      partial<StationRunReaderPort>({
        unfinishedOfTeam: async () => [
          unfinishedRow('run_queued'),
          unfinishedRow('run_claimed', {
            progress: 'in-progress',
            startedAt: STARTED,
            config: {
              prompt: null,
              harness: 'codex',
              model: 'gpt-5',
              effort: null,
              profile: null,
              image: null,
              repositories: [],
              skills: [],
              tools: [],
              decisions: false,
              memories: false,
              memoryFiles: [],
            },
          }),
          unfinishedRow('run_stopping', { progress: 'stopping' }),
          unfinishedRow('run_suspended', { progress: null }),
        ],
      }),
      NO_DISPATCHES,
      HASH,
      silentLogger,
    );

    expect(
      (await stations.unfinished('team_1')).map((each) => [
        each.runId,
        each.progress,
        each.harness,
        each.model,
      ]),
    ).toEqual([
      ['run_queued', 'queued', 'claude-code', null],
      ['run_claimed', 'in-progress', 'codex', 'gpt-5'],
      ['run_stopping', 'stopping', 'claude-code', null],
    ]);
  });
});

describe('StationRuns.traced', () => {
  it('shortens what a task asks and what a run wrote, and leaves out empty notes', async () => {
    const stations = new StationRuns(
      partial<StationRunReaderPort>({
        traced: async () => ({
          tasks: [
            {
              taskId: 'task_1',
              title: 'Fix the queue',
              description: `  ${'a'.repeat(400)}  `,
              stationId: 'station_1',
            },
            {
              taskId: 'task_2',
              title: 'Tidy up',
              description: '   ',
              stationId: 'station_1',
            },
          ],
          stations: [
            {
              stationId: 'station_1',
              name: 'Implementation',
              color: '#edc12b',
              position: 0,
              stations: 3,
            },
          ],
          notes: new Map([
            ['run_1', ' Done '],
            ['run_2', '  '],
          ]),
        }),
      }),
      NO_DISPATCHES,
      HASH,
      silentLogger,
    );

    const traced = await stations.traced({
      taskIds: ['task_1', 'task_2'],
      runIds: ['run_1', 'run_2'],
      stationIds: ['station_1'],
    });

    expect(traced.tasks.map((each) => each.input?.length ?? null)).toEqual([
      300,
      null,
    ]);
    expect(traced.stations).toEqual([
      {
        stationId: 'station_1',
        name: 'Implementation',
        color: '#edc12b',
        position: 0,
        count: 3,
      },
    ]);
    expect([...traced.outputs]).toEqual([['run_1', 'Done']]);
  });
});

describe('StationRuns.taskRunOf', () => {
  const dispatched = (
    subject: Parameters<typeof Dispatch.ordered>[0]['subject'],
  ): DispatchRepository => ({
    ...NO_DISPATCHES,
    find: async () =>
      Dispatch.ordered({
        id: RunId.of('run_1'),
        workspaceId: WorkspaceId.of('ws_1'),
        teamId: TeamId.of('team_1'),
        subject,
        configuredAs: null,
        order: runOrderOf(RunId.of('run_1')),
        now: QUEUED,
      }),
  });

  it('names the task and team of a run ordered for a task', async () => {
    const stations = new StationRuns(
      readingOnly(row()),
      dispatched({
        kind: 'task',
        taskId: TaskId.of('task_1'),
        revision: TaskRevision.of(0),
        stationId: StationId.of('station_1'),
        driver: 'line' as const,
      }),
      HASH,
      silentLogger,
    );

    expect(await stations.taskRunOf('run_1')).toEqual({
      runId: 'run_1',
      workspaceId: 'ws_1',
      taskId: 'task_1',
      teamId: 'team_1',
    });
  });

  it('names no task for a chat run or a run Work did not order', async () => {
    const chat = new StationRuns(
      readingOnly(row()),
      dispatched({ kind: 'chat', chatId: ChatId.of('chat_1') }),
      HASH,
      silentLogger,
    );
    const unordered = new StationRuns(
      readingOnly(row()),
      NO_DISPATCHES,
      HASH,
      silentLogger,
    );

    expect(await chat.taskRunOf('run_1')).toBeNull();
    expect(await unordered.taskRunOf('run_1')).toBeNull();
  });
});
