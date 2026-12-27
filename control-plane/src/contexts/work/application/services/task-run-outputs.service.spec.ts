import type {
  RunFacts,
  RunFactsPort,
} from '@runs/application/ports/run-facts.port';
import type { RunJournalReadingsPort } from '@runs/application/ports/run-journal-readings.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import type { RunJournalReaderPort } from '@work/application/ports/run-journal-reader.port';
import type {
  AgentRun,
  TaskHistoryPort,
} from '@work/application/ports/task-history.port';
import { TaskRunOutputs } from '@work/application/services/task-run-outputs.service';
import type { LineMap } from '@work/domain/value-objects/line-map.vo';
import { describe, expect, it } from 'vitest';

const AT = new Date('2026-12-03T02:24:25.000Z');
const C0 = '0'.repeat(40);
const C1 = '1'.repeat(40);

const agentRun = (id: string, station: string): AgentRun => ({
  runId: RunId.of(id),
  lineId: LineId.of('line_1'),
  stationId: StationId.of(station),
  orderedAt: AT,
});

const service = (
  runs: readonly AgentRun[],
  over: { orderedWith?: LineId | null; lineGone?: boolean } = {},
) =>
  new TaskRunOutputs(
    partial<TaskHistoryPort>({
      agentRuns: async () => [...runs],
      agentRunBefore: async () => runs[runs.length - 1] ?? null,
      pullRequestWrites: async () => [
        { runId: RunId.of('run_review'), repository: null, at: AT },
      ],
    }),
    partial<RunFactsPort>({
      of: async () => [
        partial<RunFacts>({
          runId: RunId.of('run_build'),
          line: over.orderedWith ?? null,
          startedFrom: {
            attempt: 1,
            archiveId: null,
            archiveRestoredFrom: null,
            at: AT,
            checkouts: [{ path: 'api', commit: C0 }],
          },
          endHeads: [
            { path: 'api', commit: C1 },
            { path: 'web', commit: C0 },
          ],
        }),
      ],
    }),
    partial<RunJournalReaderPort>({
      changesOfTask: async () => [
        {
          runId: 'run_build',
          checkouts: ['api'],
          paths: ['/w/api/CHANGELOG.md'],
        },
      ],
    }),
    partial<RunJournalReadingsPort>({
      workingCopyPathsIn: () => ['api/CHANGELOG.md'],
    }),
    partial<LineMapsPort>({
      find: async () => (over.lineGone === true ? null : partial<LineMap>({})),
    }),
  );

const outputs = (runs: readonly AgentRun[]) =>
  service(runs).ofTask(TaskId.of('task_1'));

describe('what the agent runs of a task left behind', () => {
  it('gives each run its start and end commits by checkout, the files it changed and its writes of the pull request', async () => {
    expect(
      await outputs([
        agentRun('run_build', 'build'),
        agentRun('run_review', 'review'),
      ]),
    ).toEqual([
      expect.objectContaining({
        runId: RunId.of('run_build'),
        heads: [
          { folder: 'api', started: C0, ended: C1 },
          { folder: 'web', started: null, ended: C0 },
        ],
        changed: ['api/CHANGELOG.md'],
        pullRequestWrites: [],
      }),
      expect.objectContaining({
        runId: RunId.of('run_review'),
        heads: [],
        changed: [],
        pullRequestWrites: [{ repository: null, at: AT }],
      }),
    ]);
  });

  it.each([
    ['the line it was ordered with', LineId.of('line_2'), false, 'line_2'],
    ['no line once that line is deleted too', LineId.of('line_2'), true, null],
    ['no line when none was stored with it', null, false, null],
  ])(
    'gives a run whose station is deleted %s',
    async (_, orderedWith, lineGone, expected) => {
      const gone = { ...agentRun('run_build', 'build'), lineId: null };
      const found = service([gone], { orderedWith, lineGone });
      const task = TaskId.of('task_1');

      expect((await found.ofTask(task))[0].lineId?.value ?? null).toBe(
        expected,
      );
      expect((await found.runBefore(task, AT))?.lineId?.value ?? null).toBe(
        expected,
      );
    },
  );

  it('leaves a run of a living station with the line of that station', async () => {
    const found = service([agentRun('run_build', 'build')], {
      orderedWith: LineId.of('line_2'),
    });
    const task = TaskId.of('task_1');

    expect((await found.ofTask(task))[0].lineId?.value).toBe('line_1');
    expect((await found.runBefore(task, AT))?.lineId?.value).toBe('line_1');
  });

  it('reads nothing more for a task without runs', async () => {
    expect(await outputs([])).toEqual([]);
  });
});
