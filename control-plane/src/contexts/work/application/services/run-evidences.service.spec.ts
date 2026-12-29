import type {
  ChangeHunk,
  JournalStep,
  RunJournal,
} from '@runs/application/contracts/run-journal.contract';
import type {
  RunFacts,
  RunFactsPort,
} from '@runs/application/ports/run-facts.port';
import { runJournalReadings as realJournalReadings } from '@runs/application/ports/run-journal-readings.fake-spec';
import type { WorkingCopyHandoffsPort } from '@runs/application/ports/working-copy-handoffs.port';
import { firstOf } from '@shared-kernel/domain/item-at';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { StationName } from '@shared-kernel/domain/value-objects/station-name.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import type { RunJournalReaderPort } from '@work/application/ports/run-journal-reader.port';
import { cannedJournalReadings as runJournalReadings } from '@work/application/ports/runs.fake-spec';
import { RunEvidences } from '@work/application/services/run-evidences.service';
import { Dispatch } from '@work/domain/aggregates/dispatch.aggregate';
import type { Task } from '@work/domain/aggregates/task.aggregate';
import type { DispatchRepository } from '@work/domain/repositories/dispatch.repository';
import type { TaskRepository } from '@work/domain/repositories/task.repository';
import { Branch } from '@work/domain/value-objects/branch.vo';
import { BriefedTask } from '@work/domain/value-objects/briefed-task.vo';
import {
  runOrderOf,
  trialOrderOf,
} from '@work/domain/value-objects/dispatch-order.fake-spec';
import { DispatchOrder } from '@work/domain/value-objects/dispatch-order.vo';
import type { DispatchSubject } from '@work/domain/value-objects/dispatch-subject';
import type { LineMap } from '@work/domain/value-objects/line-map.vo';
import { StationConfig } from '@work/domain/value-objects/station-config.vo';
import { TaskDescription } from '@work/domain/value-objects/task-description.vo';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { TaskRevision } from '@work/domain/value-objects/task-revision.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { describe, expect, it, vi } from 'vitest';

const stepOf = (change: Partial<JournalStep>): JournalStep => ({
  kind: 'message',
  text: '',
  status: null,
  tool: null,
  detail: null,
  ms: 0,
  startedAt: new Date('2026-09-30T10:00:00.000Z'),
  locations: [],
  input: null,
  output: null,
  change: null,
  ...change,
});

const journal: RunJournal = {
  runId: 'run_1',
  attempt: 1,
  firstStep: 0,
  steps: [
    stepOf({ kind: 'thought', text: 'Retry in the request.' }),
    stepOf({
      kind: 'tool',
      tool: 'edit',
      text: 'src/uploads.ts',
      input: 'x'.repeat(5_000),
      change: {
        path: '/workspace/api/src/uploads.ts',
        before: 'a\nb\nc\n',
        after: 'a\nB\nc\n',
      },
    }),
    stepOf({
      kind: 'tool',
      tool: 'edit',
      text: 'src/uploads.ts',
      change: {
        path: '/workspace/api/src/uploads.ts',
        before: 'a\nB\nc\n',
        after: 'a\nB\nc\nd\n',
      },
    }),
  ],
  spans: [],
  ms: null,
  marks: {
    startedAt: null,
    readyAt: null,
    firstAgentUpdateAt: null,
    lastAgentUpdateAt: null,
    agentStoppedAt: null,
    endedAt: null,
  },
  spent: null,
  runSpend: { known: true, totalCost: null, meteredCost: null },
  egressEnforcement: null,
  activity: null,
  background: [],
  workingCopyDiff: null,
};

const ATTEMPTS: RunJournal[] = [
  { ...journal, steps: journal.steps.slice(0, 2) },
  {
    ...journal,
    attempt: 2,
    firstStep: 1_000_000,
    steps: [
      ...journal.steps.slice(2),
      stepOf({
        kind: 'tool',
        tool: 'execute',
        text: 'npm test',
        detail: `${'x\n'.repeat(2_000)} Tests  177 passed (177)`,
      }),
    ],
  },
];

const ORDERED_AT = new Date('2026-09-30T09:00:00.000Z');

const TASK_RUN = partial<RunFacts>({
  runId: RunId.of('run_1'),
  checkouts: ['api'],
  startedFrom: {
    attempt: 1,
    archiveId: null,
    archiveRestoredFrom: null,
    at: new Date('2026-09-30T09:01:00.000Z'),
    checkouts: [{ path: 'api', commit: 'aaa1111' }],
  },
  endHeads: [{ path: 'api', commit: 'aaa1111' }],
});

// The run that left run_1 its working copy, ending on the commit run_1 began on.
const LEFT_IT = partial<RunFacts>({
  runId: RunId.of('run_0'),
  checkouts: ['api'],
  endHeads: [{ path: 'api', commit: 'aaa1111' }],
});

const REPLAY = partial<RunFacts>({
  runId: RunId.of('replay_1'),
  checkouts: ['api'],
});

const BLOCKING_REPLAY = partial<RunFacts>({
  runId: RunId.of('replay_2'),
  checkouts: ['api'],
});

const BRIEFED = BriefedTask.of({
  stationId: StationId.of('station_1'),
  title: 'Retry uploads, as briefed',
  description: 'They failed then.',
  reviewing: null,
  attachments: [],
  notes: [],
  openReviewComments: [],
});

const CONFIG = StationConfig.rehydrate(
  {
    prompt: null,
    harness: 'dev',
    model: null,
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
  'f'.repeat(64),
);

const dispatchOf = (
  id: RunId,
  subject: DispatchSubject,
  order: DispatchOrder = trialOrderOf(id),
): Dispatch =>
  Dispatch.trialOrdered({
    id,
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: null,
    subject,
    configuredAs: CONFIG,
    briefedTask: BRIEFED,
    order,
    now: new Date('2026-09-30T10:00:00.000Z'),
  });

const DISPATCHES = new Map<string, Dispatch>([
  [
    'run_1',
    Dispatch.ordered({
      id: TASK_RUN.runId,
      workspaceId: WorkspaceId.of('ws_1'),
      teamId: null,
      subject: {
        kind: 'task',
        taskId: TaskId.of('task_1'),
        revision: TaskRevision.of(0),
        stationId: StationId.of('station_1'),
        driver: 'line' as const,
      },
      configuredAs: null,
      briefedTask: BRIEFED,
      order: runOrderOf(TASK_RUN.runId),
      now: ORDERED_AT,
    }),
  ],
  [
    'replay_1',
    dispatchOf(REPLAY.runId, {
      kind: 'trial',
      basedOn: TASK_RUN.runId,
      taskId: TaskId.of('task_1'),
      stationId: StationId.of('station_1'),
      asOf: null,
      repositories: [],
      followUp: null,
    }),
  ],
  [
    'replay_2',
    dispatchOf(
      RunId.of('replay_2'),
      {
        kind: 'trial',
        basedOn: TASK_RUN.runId,
        taskId: TaskId.of('task_1'),
        stationId: StationId.of('station_1'),
        asOf: null,
        repositories: [],
        followUp: null,
      },
      DispatchOrder.of({
        kind: 'trial',
        runId: RunId.of('replay_2'),
        snapshot: {
          runId: 'replay_2',
          blockedTools: ['pull-request', 'linear.comment'],
        },
      }),
    ),
  ],
]);

const HUNK: ChangeHunk = {
  id: 'api/src/uploads.ts#1',
  path: 'api/src/uploads.ts',
  index: 1,
  header: '@@ -1,3 +1,4 @@',
  lines: [' a', '-b', '+B', ' c', '+d'],
};

const hunksIn = vi.fn(() => [HUNK]);

const TASK_LINE = partial<LineMap>({});

const realReadings = realJournalReadings();

// The attempts of a run that only read: no step left a file changed.
const READ_ONLY: RunJournal[] = ATTEMPTS.map((each) => ({
  ...each,
  steps: each.steps.filter((step) => step.change === null),
}));

// The attempts, with the runner telling whether the run left its checkout other than it began.
const toldChanged = (
  attempts: readonly RunJournal[],
  changedSinceStart: boolean,
): RunJournal[] =>
  attempts.map((each) => ({
    ...each,
    workingCopyDiff: [
      { path: 'api', diff: '', changedLines: 0, changedSinceStart },
    ],
  }));

// The attempts, with the diff of the working copy the runner journalled before it told whether the run changed it.
const diffed = (attempts: readonly RunJournal[], diff: string): RunJournal[] =>
  attempts.map((each) => ({
    ...each,
    workingCopyDiff: [
      {
        path: 'api',
        diff,
        changedLines: diff.split('\n').filter((line) => /^[+-][^+-]/.test(line))
          .length,
        changedSinceStart: null,
      },
    ],
  }));

const EARLIER_CHANGE =
  'diff --git a/api/retry.ts b/api/retry.ts\n@@ -1 +1 @@\n-old\n+retried';

const evidences = (
  attempts: readonly RunJournal[] = ATTEMPTS,
  left: { run: RunFacts; attempts: readonly RunJournal[] } | null = null,
) =>
  new RunEvidences(
    partial<RunFactsPort>({
      of: async (ids: readonly RunId[]) => {
        const id = firstOf(ids);

        return [
          TASK_RUN,
          REPLAY,
          BLOCKING_REPLAY,
          ...(left ? [left.run] : []),
        ].filter((each) => id !== undefined && each.runId.equals(id));
      },
    }),
    partial<TaskRepository>({
      find: async () =>
        partial<Task>({
          id: TaskId.of('task_1'),
          title: TaskTitle.of('Retry uploads'),
          description: TaskDescription.of('They fail on a flaky network.'),
          handoverOf: (run: RunId, line: LineMap | null) =>
            run.equals(TASK_RUN.runId) && line === TASK_LINE
              ? {
                  note: TaskNoteBody.of('Retry in the request.'),
                  to: { kind: 'station', name: StationName.of('Code Review') },
                }
              : null,
          roundAt: (
            station: StationId,
            orderedAt: Date,
            line: LineMap | null,
          ) =>
            station.equals(StationId.of('station_1')) &&
            orderedAt.getTime() === ORDERED_AT.getTime() &&
            line === TASK_LINE
              ? {
                  round: 2,
                  asks: [TaskNoteBody.of('Rebase the branch on main.')],
                }
              : null,
          branch: Branch.of('spotlight/fix-retry-uploads'),
          base: null,
        }),
    }),
    partial<RunJournalReaderPort>({
      attemptsOfRun: async (id: RunId) =>
        left && id.equals(left.run.runId) ? [...left.attempts] : [...attempts],
    }),
    partial<DispatchRepository>({
      find: async (id: RunId) => DISPATCHES.get(id.value) ?? null,
    }),
    runJournalReadings({
      hunksIn,
      fileChangesOf: (each) => realReadings.fileChangesOf(each),
      workingCopyPathsIn: (changes) => realReadings.workingCopyPathsIn(changes),
      changedSinceStartIn: (each) => realReadings.changedSinceStartIn(each),
      sameChangeIn: (one, other) => realReadings.sameChangeIn(one, other),
    }),
    partial<LineMapsPort>({
      findByStation: async (station: StationId) =>
        station.equals(StationId.of('station_1')) ? TASK_LINE : null,
    }),
    partial<WorkingCopyHandoffsPort>({
      leftWorkingCopyOf: async (id: RunId) =>
        left && id.equals(TASK_RUN.runId) ? left.run.runId : null,
    }),
  );

describe('RunEvidences', () => {
  it('numbers the run’s steps by attempt, as the Run page and citations name them, clipping long outputs', async () => {
    const evidence = await evidences().of('run_1');

    expect(evidence?.title).toBe('Retry uploads');
    expect(evidence?.description).toBe('They fail on a flaky network.');
    expect(evidence?.steps.map((each) => each.index)).toEqual([
      0, 1, 1_000_000, 1_000_001,
    ]);
    expect(evidence?.steps[1]?.input?.length).toBeLessThan(2_100);
    expect(evidence?.steps[1]?.tool).toBe('edit');
  });

  it('tells a replay by the task its original was briefed with, and by its own steps and changes', async () => {
    const evidence = await evidences().of('replay_1');

    expect(evidence).toMatchObject({
      runId: 'replay_1',
      taskId: 'task_1',
      title: 'Retry uploads, as briefed',
      description: 'They failed then.',
      branch: 'spotlight/fix-retry-uploads',
      base: null,
    });
    expect(evidence?.hunks).toEqual([HUNK]);
  });

  it('names the tools of the station that a replay could not call, and none for a task run or a replay that recorded none', async () => {
    expect((await evidences().of('replay_2'))?.blockedTools).toEqual([
      'pull-request',
      'linear.comment',
    ]);
    expect((await evidences().of('replay_1'))?.blockedTools).toEqual([]);
    expect((await evidences().of('run_1'))?.blockedTools).toEqual([]);
  });

  it('hands on the note a task run handed its task over with, named on the line of the station it ran at, and none for a replay, whose handover never reached the task', async () => {
    expect((await evidences().of('run_1'))?.handover).toEqual({
      note: 'Retry in the request.',
      to: { kind: 'station', name: 'Code Review' },
    });
    expect((await evidences().of('replay_1'))?.handover).toBeNull();
  });

  it('names the round of the task at the station, by when the run or a replay’s original was ordered, with what was asked since', async () => {
    const stationRound = {
      round: 2,
      asks: ['Rebase the branch on main.'],
    };

    expect((await evidences().of('run_1'))?.stationRound).toEqual(stationRound);
    expect((await evidences().of('replay_1'))?.stationRound).toEqual(
      stationRound,
    );
  });

  it('says whether a run made a change of its own by the tree its runner said it left, not by its tools or its HEAD', async () => {
    // A review that read the branch, and a run that edited with sed and committed nothing.
    expect(
      (await evidences(toldChanged(READ_ONLY, false)).of('run_1'))?.ownChange,
    ).toBe(false);
    expect(
      (await evidences(toldChanged(READ_ONLY, true)).of('run_1'))?.ownChange,
    ).toBe(true);
    expect(
      (await evidences(toldChanged(ATTEMPTS, false)).of('run_1'))?.ownChange,
    ).toBe(false);
  });

  it('tells another context whether a run made a change of its own, and nothing for a run it cannot find', async () => {
    expect(
      await evidences(toldChanged(READ_ONLY, true)).ownChangeOf('run_1'),
    ).toBe(true);
    expect(await evidences().ownChangeOf('run_gone')).toBeNull();
  });

  it('says a run its runner did not tell about made a change of its own where its tools edited a file, and does not know otherwise', async () => {
    expect((await evidences().of('run_1'))?.ownChange).toBe(true);
    expect((await evidences(READ_ONLY).of('run_1'))?.ownChange).toBeNull();
    expect((await evidences(READ_ONLY).of('replay_1'))?.ownChange).toBeNull();
  });

  it('says a run its runner did not tell about that began where the run before it ended, and left the change that run left, made none of its own', async () => {
    const earlier = {
      run: LEFT_IT,
      attempts: diffed(READ_ONLY, EARLIER_CHANGE),
    };

    // A review that read the branch an earlier run left.
    expect(
      (await evidences(diffed(READ_ONLY, EARLIER_CHANGE), earlier).of('run_1'))
        ?.ownChange,
    ).toBe(false);
    // A run that edited with sed on top, committing nothing.
    expect(
      (
        await evidences(
          diffed(READ_ONLY, `${EARLIER_CHANGE}\n+and backed off`),
          earlier,
        ).of('run_1')
      )?.ownChange,
    ).toBe(true);
    // The run before it ended elsewhere: what this run began on is not what that one left.
    expect(
      (
        await evidences(diffed(READ_ONLY, EARLIER_CHANGE), {
          ...earlier,
          run: partial<RunFacts>({
            ...LEFT_IT,
            endHeads: [{ path: 'api', commit: 'bbb2222' }],
          }),
        }).of('run_1')
      )?.ownChange,
    ).toBeNull();
    // A diff the runner cut short tells nothing.
    expect(
      (
        await evidences(
          diffed(READ_ONLY, EARLIER_CHANGE).map((each) => ({
            ...each,
            workingCopyDiff: (each.workingCopyDiff ?? []).map((diff) => ({
              ...diff,
              changedLines: diff.changedLines + 1,
            })),
          })),
          earlier,
        ).of('run_1')
      )?.ownChange,
    ).toBeNull();
  });

  it('hands on the hunks of every attempt in the run’s checkouts', async () => {
    const evidence = await evidences().of('run_1');

    expect(evidence?.hunks).toEqual([HUNK]);
    expect(hunksIn).toHaveBeenLastCalledWith(ATTEMPTS, ['api']);
  });

  it('shows what a command printed, keeping the end of a long output', async () => {
    const output = (await evidences().of('run_1'))?.steps[3]?.output;

    expect(output).toContain('Tests  177 passed (177)');
    expect(output?.length).toBeLessThan(2_100);
  });

  it('keeps a long command whole, note and last line, and leaves out its input, which repeats it cut shorter', async () => {
    const command = `cat > /tmp/note.md <<'EOF'\n## Plan\n${'Change the route. '.repeat(250)}\nDecisions for a person: none.\nEOF\nspotlight handover --next implementation < /tmp/note.md`;
    const [step] =
      (
        await evidences([
          {
            ...journal,
            steps: [
              stepOf({
                kind: 'tool',
                tool: 'execute',
                text: command,
                input: JSON.stringify({ command }, null, 2).slice(0, 4_000),
              }),
            ],
          },
        ]).of('replay_1')
      )?.steps ?? [];

    expect(step.text).toBe(command);
    expect(step.input).toBeNull();
  });

  it('keeps both ends of a command past what any note needs, the input of a tool whose text is not its command, what else a command’s input names, and the usual length for the text of other tools', async () => {
    const [command, titled, inCwd, edited, viewed] =
      (
        await evidences([
          {
            ...journal,
            steps: [
              stepOf({
                kind: 'tool',
                tool: 'execute',
                text: `start ${'x'.repeat(20_000)} end`,
              }),
              stepOf({
                kind: 'tool',
                tool: 'execute',
                text: 'Terminal',
                input: '{\n  "command": "npm test"\n}',
              }),
              stepOf({
                kind: 'tool',
                tool: 'execute',
                text: 'npm test',
                input: JSON.stringify({ command: 'npm test', cwd: 'web' }),
              }),
              stepOf({
                kind: 'tool',
                tool: 'edit',
                text: `edit ${'y'.repeat(5_000)}`,
              }),
              stepOf({
                kind: 'tool',
                tool: 'edit',
                text: 'view',
                input: JSON.stringify({ command: 'view', path: 'a.ts' }),
              }),
            ],
          },
        ]).of('replay_1')
      )?.steps ?? [];

    expect(command.text).toMatch(/^start x+\n…\nx+ end$/);
    expect(command.text.length).toBeLessThan(12_100);
    expect(titled.input).toBe('{\n  "command": "npm test"\n}');
    expect(inCwd.input).toBe('{\n  "cwd": "web"\n}');
    expect(edited.text.length).toBeLessThan(4_100);
    expect(viewed.input).toBe('{"command":"view","path":"a.ts"}');
  });
});
