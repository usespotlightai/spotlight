import type {
  JournalStep,
  RunJournal,
} from '@runs/application/contracts/run-journal.contract';
import type { TurnFacts } from '@runs/application/ports/run-turns.port';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { firstOf } from '@shared-kernel/domain/item-at';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { LineKey } from '@shared-kernel/domain/value-objects/line-key.vo';
import { LineName } from '@shared-kernel/domain/value-objects/line-name.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { StationKey } from '@shared-kernel/domain/value-objects/station-key.vo';
import { StationName } from '@shared-kernel/domain/value-objects/station-name.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type {
  BeforeHookEvent,
  HookDecision,
} from '@work/application/ports/lifecycle-hooks.port';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import { pullRequestChecks } from '@work/application/ports/pull-request-checks.fake-spec';
import type { RunJournalReaderPort } from '@work/application/ports/run-journal-reader.port';
import {
  heldTurn,
  cannedJournalReadings as runJournalReadings,
  turnFacts,
} from '@work/application/ports/runs.fake-spec';
import type {
  TaskViewDto,
  TaskViewsPort,
} from '@work/application/ports/task-views.port';
import { ClaimEvidence } from '@work/application/services/claim-evidence.service';
import type { FilesLoader } from '@work/application/services/files-loader.service';
import { LineResuming } from '@work/application/services/line-resuming.service';
import {
  NO_TOOL_CHANGE,
  resumingWith,
} from '@work/application/services/resume-task-run.fake-spec';
import { RunRouting } from '@work/application/services/run-routing.service';
import { TakeTurn } from '@work/application/services/take-turn.service';
import { Dispatch } from '@work/domain/aggregates/dispatch.aggregate';
import { Task } from '@work/domain/aggregates/task.aggregate';
import { TaskAsked } from '@work/domain/events/task-asked.event';
import type { DispatchRepository } from '@work/domain/repositories/dispatch.repository';
import type { TaskRepository } from '@work/domain/repositories/task.repository';
import { Attachment } from '@work/domain/value-objects/attachment.vo';
import { AwaitedTurn } from '@work/domain/value-objects/awaited-turn.vo';
import { PULL_REQUEST } from '@work/domain/value-objects/built-in-tools';
import { runOrderOf } from '@work/domain/value-objects/dispatch-order.fake-spec';
import { HoldId } from '@work/domain/value-objects/hold-id.vo';
import {
  lineMapOf,
  routesOf,
  stationOf,
} from '@work/domain/value-objects/line-map.fake-spec';
import type { LineMap } from '@work/domain/value-objects/line-map.vo';
import { NotePosition } from '@work/domain/value-objects/note-position.vo';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { TaskRank } from '@work/domain/value-objects/task-rank.vo';
import { TaskRevision } from '@work/domain/value-objects/task-revision.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { everybodyActs } from '@work/domain/value-objects/team-actors.fake-spec';
import { TeamMembers } from '@work/domain/value-objects/team-members.vo';
import { TeamStanding } from '@work/domain/value-objects/team-standing.vo';
import { Voice } from '@work/domain/value-objects/voice.vo';
import { describe, expect, it } from 'vitest';

const MEMBER = TeamStanding.of({
  seesTeam: true,
  actsOnTeam: true,
  memberOfTeam: true,
});

const NOW = new Date('2026-09-17T09:00:00.000Z');

const TASK_VIEW = partial<TaskViewDto>({ taskId: 'task_1', runId: 'run_1' });

const line = () =>
  lineMapOf({
    id: LineId.of('line_1'),
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TeamId.of('team_1'),
    key: LineKey.of('default'),
    name: LineName.of('Default'),
    stations: [
      stationOf({
        id: StationId.of('station_0'),
        key: StationKey.of('backlog'),
        name: StationName.of('Backlog'),
        position: 0,
        color: '#a3a8b0',
        kind: 'backlog',
      }),
      stationOf({
        id: StationId.of('station_1'),
        key: StationKey.of('build'),
        name: StationName.of('Build'),
        position: 1,
        color: '#a3a8b0',
        harness: HarnessId.of('dev'),
        routes: routesOf({ stations: [StationId.of('station_2')] }),
      }),
      stationOf({
        id: StationId.of('station_2'),
        key: StationKey.of('deploy'),
        name: StationName.of('Deploy'),
        position: 2,
        color: '#a3a8b0',
        harness: HarnessId.of('dev'),
      }),
      stationOf({
        id: StationId.of('station_3'),
        key: StationKey.of('completed'),
        name: StationName.of('Completed'),
        position: 3,
        color: '#a3a8b0',
        kind: 'completed',
      }),
    ],
  });

const claimedByTheRun = () =>
  Task.add({
    line: line(),
    at: StationId.of('station_1'),
    title: TaskTitle.of('Fix the queue'),
    rank: TaskRank.of('i'),
    createdBy: UserId.of('user_1'),
    now: NOW,
    newId: () => 'task_1',
  }).assignRun(RunId.of('run_1'), line());

const attaching = () => {
  const asked: [string, readonly string[]][] = [];
  const taken: [string, readonly string[]][] = [];

  return partial<
    FilesLoader & {
      asked: [string, readonly string[]][];
      taken: [string, readonly string[]][];
    }
  >({
    asked,
    taken,
    uploadedBy: async (
      run: RunId,
      workspaceId: WorkspaceId,
      ids: readonly string[],
    ) => {
      asked.push([`${run.value}@${workspaceId.value}`, ids]);
      return ids.map((id) =>
        Attachment.of({
          id,
          name: `${id.replace('file_', '')}.png`,
          contentType: 'image/png',
          size: 3,
        }),
      );
    },
    takenIn: async (workspaceId: WorkspaceId, files: readonly Attachment[]) =>
      void taken.push([workspaceId.value, files.map((each) => each.id.value)]),
  });
};

const RUN = RunId.of('run_1');

const heldWithATurn = () =>
  Task.add({
    line: line(),
    at: StationId.of('station_1'),
    title: TaskTitle.of('Fix the queue'),
    rank: TaskRank.of('i'),
    createdBy: UserId.of('user_1'),
    now: NOW,
    newId: () => 'task_1',
  })
    .heldOnMessage(
      null,
      {
        id: HoldId.of('hold_1'),
        members: TeamMembers.of([UserId.of('user_1')]),
        line: line(),
        currentRunStarted: false,
        at: NOW,
      },
      {
        line: line(),
        body: TaskNoteBody.of('Flatten the cards, then carry on.'),
        at: NOW,
        voice: Voice.person(UserId.of('user_1')),
      },
      StationId.of('station_1'),
      { person: UserId.of('user_1'), team: MEMBER, actors: everybodyActs },
    )
    .assignRun(RUN, line())
    .acknowledgeUpTo(RUN, NotePosition.of(1), NOW);

const dispatched = () =>
  Dispatch.ordered({
    id: RUN,
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TeamId.of('team_1'),
    subject: {
      kind: 'task',
      taskId: TaskId.of('task_1'),
      revision: TaskRevision.of(0),
      stationId: StationId.of('station_1'),
      driver: 'line' as const,
    },
    configuredAs: null,
    order: runOrderOf(RUN),
    now: NOW,
  }).enqueuedAsRun();

interface Turning {
  readonly decision?: HookDecision;
  readonly task?: Task | (() => Task | null) | null;
  readonly lastWords?: string;
  readonly files?: FilesLoader;
  readonly attempts?: RunJournal[];
  readonly line?: () => LineMap;
  // The run is let go of while the hooks are asked.
  readonly endsMeanwhile?: boolean;
}

const turning = (over: Turning = {}) => {
  const held = heldTurn(null);
  const tasks: Task[] = [];
  const hookCalls: BeforeHookEvent[] = [];
  const clock = { now: () => NOW, sleep: async () => {} };
  const files =
    over.files ??
    partial<FilesLoader>({
      uploadedBy: async () => [],
      takenIn: async () => {},
    });
  const taskOf = () =>
    typeof over.task === 'function' ? over.task() : (over.task ?? null);
  const taskStore = partial<TaskRepository>({
    find: async () => tasks[tasks.length - 1] ?? taskOf(),
    save: async (each: Task) => {
      tasks.push(each);
    },
  });
  const dispatches: DispatchRepository = {
    find: async () => dispatched(),
    add: async () => undefined,
    save: async () => undefined,
  };
  const journals = partial<RunJournalReaderPort>({
    attemptsOfRun: async () => over.attempts ?? [],
  });
  const readings = runJournalReadings({
    lastWordsIn: () => over.lastWords ?? null,
  });
  const taking = new TakeTurn(
    held.turns,
    held.runs,
    dispatches,
    taskStore,
    partial<LineMapsPort>({
      findByStation: async () => (over.line ?? line)(),
    }),
    journals,
    partial<TaskViewsPort>({ of: async () => TASK_VIEW }),
    {
      listens: async () => true,
      revisionOf: async () => null,
      beforePush: async () => ({ denial: null, afterFailure: false }),
      before: async (_task, event) => {
        hookCalls.push(event);

        if (over.endsMeanwhile) {
          held.hold(null);
        }

        return over.decision ?? { kind: 'allowed' };
      },
      beforeRunStart: async () => ({ kind: 'allowed', sections: [] }),
      beforeReplayStart: async () => ({
        kind: 'allowed',
        sections: [],
        skipped: [],
      }),
      after: async () => {},
    },
    files,
    new RunRouting(
      { placementsAt: async () => [] },
      { runIdFor: async () => RunId.of('run_2') },
      clock,
      pullRequestChecks(),
    ),
    readings,
    resumingWith(held.runs, dispatches),
    new LineResuming(
      { placementsAt: async () => [] },
      { of: async () => [] },
      { runIdFor: async () => RunId.of('run_2') },
      clock,
    ),
    new ClaimEvidence(journals, readings),
  );

  return {
    tasks,
    hookCalls,
    taking,
    runs: held.runs,
    current: held.current,
    async take(facts: TurnFacts): Promise<void> {
      held.hold(facts);
      await taking.take(RUN, facts.attempt);
    },
  };
};

describe('TakeTurn', () => {
  const handingOver = (
    next: string,
    note = 'Ready for review.',
    files: NonNullable<TurnFacts['handover']>['files'] = [],
  ) =>
    turnFacts({
      handover: { next, note, suggest: '', files },
      session: 'session_1',
    });

  const reviewing = handingOver('review', 'Which queue should I drain?');

  describe('a turn that asks a person', () => {
    it('keeps the turn, and puts the task to the person with the run’s note, session and turn', async () => {
      const turn = turning({ task: claimedByTheRun() });

      await turn.take(reviewing);

      const task = firstOf(turn.tasks);
      expect(turn.runs.keep).toHaveBeenCalledWith(RUN, 1);
      expect(task?.awaitingReview).toBe(true);
      expect(task?.hasCurrentRun(RUN)).toBe(true);
      expect(task?.session?.value).toBe('session_1');
      expect(task?.awaitedTurn?.attempt).toBe(1);
      expect(task?.notes[0]?.body.value).toBe('Which queue should I drain?');
      expect(task?.notes[0]?.suggestsClosing).toBe(false);
    });

    it('puts the task to the person with the suggestion to close it, where the run made one', async () => {
      const turn = turning({ task: claimedByTheRun() });

      await turn.take(
        turnFacts({
          handover: {
            next: 'review',
            note: 'The retry already exists.',
            suggest: 'done',
            files: [],
          },
          session: 'session_1',
        }),
      );

      const note = firstOf(firstOf(turn.tasks)?.notes ?? []);
      expect(note?.kind).toBe('asked');
      expect(note?.suggestsClosing).toBe(true);
    });

    it('records what the run suggested with the turn the task waits on, and nothing when a hook denied the handover (DOP-37)', async () => {
      const suggesting = turnFacts({
        handover: {
          next: 'review',
          note: 'Cause is the Implementation station prompt.',
          suggest: 'elsewhere',
          files: [],
        },
        session: 'session_1',
      });
      const turn = turning({ task: claimedByTheRun() });
      const denied = turning({
        task: claimedByTheRun(),
        decision: { kind: 'denied', reason: 'The hook core/qa denied it.' },
      });

      await turn.take(suggesting);
      await denied.take(suggesting);

      expect(firstOf(turn.tasks)?.awaitedTurn?.suggestion).toEqual({
        word: 'elsewhere',
        note: 'Cause is the Implementation station prompt.',
      });
      expect(firstOf(denied.tasks)?.awaitedTurn?.suggestion).toBeNull();
    });

    it('takes the files the run handed over only now, and attaches them to the note', async () => {
      const files = attaching();
      const turn = turning({ task: claimedByTheRun(), files });

      await turn.take(
        handingOver(
          'review',
          'Here is the selector.',
          ['light', 'dark'].map((name) => ({
            id: `file_${name}`,
            name: `${name}.png`,
            contentType: 'image/png',
            size: 3,
          })),
        ),
      );

      expect(files.taken).toEqual([['ws_1', ['file_light', 'file_dark']]]);
      expect(
        turn.tasks[0]?.notes[0]?.attachments.map((each) => each.name),
      ).toEqual(['light.png', 'dark.png']);
    });

    it('puts the last words of the latest attempt to the person when the turn names no next step', async () => {
      const turn = turning({
        task: claimedByTheRun(),
        lastWords: 'Here is a draft you can use.',
      });

      await turn.take(turnFacts({ session: 'session_1' }));

      expect(turn.tasks[0]?.notes[0]?.body.value).toBe(
        'The run finished without saying where the task should go next.\n\nHere is a draft you can use.',
      );
    });

    it('resumes the run at once, asking nothing, when messages came in during the turn (R1)', async () => {
      const answeredAlready = claimedByTheRun()
        .putToAPerson(RUN, {
          line: null,
          body: TaskNoteBody.of('Approve?'),
          at: NOW,
          voice: Voice.station(RUN),
        })
        .answerAs(
          { person: UserId.of('user_1'), team: MEMBER, actors: everybodyActs },
          NotePosition.of(0),
          {
            line: null,
            body: TaskNoteBody.of('Yes.'),
            at: NOW,
            voice: Voice.person(UserId.of('user_1')),
          },
        );
      const turn = turning({ task: answeredAlready });

      await turn.take(reviewing);

      expect(turn.runs.resume).toHaveBeenCalledWith(
        RUN,
        1,
        'messages',
        expect.any(Array),
        NO_TOOL_CHANGE,
        false,
      );
      expect(turn.tasks).toEqual([]);
    });

    it('decides a redelivered turn once: the task is asked once and the turn stays kept (R5, R6)', async () => {
      const turn = turning({ task: claimedByTheRun() });

      await turn.take(reviewing);
      await turn.taking.take(RUN, 1);

      expect(turn.tasks).toHaveLength(1);
      expect(turn.runs.keep.mock.calls).toEqual([
        [RUN, 1],
        [RUN, 1],
      ]);
      expect(turn.current()?.turn).toBe('kept');
    });

    it('keeps the turn on redelivery after the task was saved but before the run was kept (R6)', async () => {
      const asked = claimedByTheRun().awaitTurn({
        turn: AwaitedTurn.of(RUN, 1),
        note: {
          line: null,
          body: TaskNoteBody.of('Which queue?'),
          at: NOW,
          voice: Voice.station(RUN),
        },
        session: null,
        runner: null,
        runAsked: true,
      });
      const turn = turning({ task: asked });

      await turn.take(reviewing);

      expect(turn.tasks).toEqual([]);
      expect(turn.runs.keep).toHaveBeenCalledWith(RUN, 1);
    });

    it('decides nothing for a turn of an earlier attempt (R8)', async () => {
      const turn = turning({ task: claimedByTheRun() });

      await turn.take(reviewing);
      await turn.taking.take(RUN, 7);

      expect(turn.tasks).toHaveLength(1);
    });
  });

  it('routes the task and finishes the run when the turn passes the task to a station', async () => {
    const turn = turning({ task: claimedByTheRun() });

    await turn.take(handingOver('deploy', 'Built.'));

    expect(turn.runs.finish).toHaveBeenCalledWith(RUN, 1);
    expect(turn.tasks[0]?.stationId.value).toBe('station_2');
    expect(turn.tasks[0]?.currentRunId?.value).toBe('run_2');
  });

  describe('a note that says checks pass (R8-23)', () => {
    const ranTests = (command: string, output: string): RunJournal =>
      partial<RunJournal>({
        attempt: 1,
        steps: [
          partial<JournalStep>({
            kind: 'tool',
            tool: 'execute',
            status: 'completed',
            text: command,
            input: JSON.stringify({ command }),
            output,
            detail: null,
            change: null,
          }),
        ],
      });
    const claiming = handingOver(
      'deploy',
      'Sorted by name. `npm run typecheck` and `npm test` pass.',
    );

    it('tells the next station what the run’s commands do not show', async () => {
      const turn = turning({
        task: claimedByTheRun(),
        attempts: [
          ranTests(
            'npm test 2>&1 | tail -8',
            [
              ' RUN  v5.1.2 /workspace/cli',
              '',
              '',
              ' Test Files  24 passed (24)',
              '      Tests  462 passed (462)',
              '   Start at  04:20:45',
              '   Duration  1.40s',
            ].join('\n'),
          ),
        ],
      });

      await turn.take(claiming);

      expect(turn.tasks[0]?.stationId.value).toBe('station_2');
      expect(firstOf(turn.tasks[0]?.notes ?? [])?.body.value).toBe(
        [
          'Sorted by name. `npm run typecheck` and `npm test` pass.',
          '',
          '**Spotlight could not confirm this note’s checks from the run’s commands.**',
          '- It says the tests pass, but the run piped its last test command, `npm test`, into `tail`, which hides whether it failed.',
          '- It says the typecheck passes, but the run ran no typecheck command Spotlight recognises.',
          'Run them again before relying on the note.',
        ].join('\n'),
      );
    });

    it('adds nothing where the run’s last commands show the checks passing', async () => {
      const turn = turning({
        task: claimedByTheRun(),
        attempts: [
          ranTests('npm run typecheck && npm test', 'Tests  462 passed'),
        ],
      });

      await turn.take(claiming);

      expect(firstOf(turn.tasks[0]?.notes ?? [])?.body.value).toBe(
        'Sorted by name. `npm run typecheck` and `npm test` pass.',
      );
    });
  });

  describe('a note that says its pull request is merged (R11-P3-9)', () => {
    it('says so where Spotlight sees the pull request open', async () => {
      const turn = turning({
        task: claimedByTheRun().recordPullRequest(
          RunId.of('run_1'),
          PullRequestUrl.of('https://github.com/acme/widgets/pull/699'),
          NOW,
          line(),
        ),
      });

      await turn.take(
        handingOver('deploy', 'Task complete: the test added and merged.'),
      );

      expect(firstOf(turn.tasks[0]?.notes ?? [])?.body.value).toBe(
        [
          'Task complete: the test added and merged.',
          '',
          '**This note says #699 is merged, but Spotlight sees it open.**',
        ].join('\n'),
      );
    });
  });

  describe('a run that suggests closing a task that has no pull request (R11-P3-9)', () => {
    const opening = () => {
      const plain = line();

      return lineMapOf({
        id: plain.id,
        workspaceId: plain.workspaceId,
        teamId: plain.teamId,
        key: plain.key,
        name: plain.name,
        stations: plain.stations.map((each) =>
          each.id.equals(StationId.of('station_1'))
            ? stationOf({
                id: each.id,
                key: each.key,
                name: each.name,
                position: each.position,
                color: '#a3a8b0',
                harness: HarnessId.of('dev'),
                routes: routesOf({ stations: [StationId.of('station_2')] }),
                tools: [PULL_REQUEST],
              })
            : each,
        ),
      });
    };
    const closing = turnFacts({
      handover: {
        next: 'review',
        note: 'Task complete. Ready to close.',
        suggest: 'done',
        files: [],
      },
      session: 'session_1',
    });

    it('says so at a station that opens pull requests', async () => {
      const turn = turning({ task: claimedByTheRun(), line: opening });

      await turn.take(closing);

      expect(firstOf(turn.tasks[0]?.notes ?? [])?.body.value).toBe(
        [
          'Task complete. Ready to close.',
          '',
          '**This note says the work is complete, but the task has no pull request.**',
        ].join('\n'),
      );
    });

    it('says nothing at a station that opens none', async () => {
      const turn = turning({ task: claimedByTheRun() });

      await turn.take(closing);

      expect(firstOf(turn.tasks[0]?.notes ?? [])?.body.value).toBe(
        'Task complete. Ready to close.',
      );
    });

    it('says so on the question when the run ends without a hand-over but its last words say the work is complete (R11-P3-19)', async () => {
      const lastWords = 'Handover complete. All changes are sound and ready.';
      const turn = turning({
        task: claimedByTheRun(),
        line: opening,
        lastWords,
      });

      await turn.take(turnFacts({ session: 'session_1' }));

      expect(firstOf(turn.tasks[0]?.notes ?? [])?.body.value).toBe(
        [
          'The run finished without saying where the task should go next.',
          '',
          lastWords,
          '',
          '**This note says the work is complete, but the task has no pull request.**',
        ].join('\n'),
      );
    });
  });

  describe('a turn a person drives', () => {
    it('resumes the line at the station when the agent hands over to it', async () => {
      const turn = turning({ task: heldWithATurn() });

      await turn.take(handingOver('build', 'Cards are flat.'));

      const resumed = firstOf(turn.tasks);

      expect(turn.runs.finish).toHaveBeenCalledWith(RUN, 1);
      expect(resumed?.onHold).toBe(false);
      expect(resumed?.holds[0]?.end).toBe('continue');
      expect(resumed?.stationId.value).toBe('station_1');
      expect(resumed?.currentRunId?.value).toBe('run_2');
      expect(resumed?.drivenByAPerson(RunId.of('run_2'))).toBe(false);
      expect(turn.hookCalls).toEqual([]);
    });

    it('moves the task on when the agent names the next station', async () => {
      const turn = turning({ task: heldWithATurn() });

      await turn.take(handingOver('deploy', 'Cards are flat.'));

      expect(turn.tasks[0]?.holds[0]?.end).toBe('move-on');
      expect(turn.tasks[0]?.stationId.value).toBe('station_2');
    });

    it('keeps the task on hold and puts it to the person when the agent hands over nothing', async () => {
      const turn = turning({ task: heldWithATurn() });

      await turn.take(turnFacts({ session: 'session_1' }));

      expect(turn.tasks[0]?.onHold).toBe(true);
      expect(turn.tasks[0]?.stationId.value).toBe('station_1');
    });
  });

  it('routes a hand-over that a stop came in during, rather than asking (R4)', async () => {
    const stopping = turning({ task: claimedByTheRun() });

    await stopping.take(turnFacts({ stopRequested: true }));

    expect(stopping.runs.finish).toHaveBeenCalledWith(RUN, 1);
    expect(stopping.tasks[0]?.awaitingReview).toBe(true);
    expect(stopping.tasks[0]?.currentRunId).toBeNull();
  });

  it('keeps the task at its station when a person stopped the run that passes it on', async () => {
    const turn = turning({ task: claimedByTheRun() });

    await turn.take({ ...handingOver('deploy'), stopRequested: true });

    expect(turn.runs.finish).toHaveBeenCalledWith(RUN, 1);
    expect(turn.tasks[0]?.stationId.value).toBe('station_1');
    expect(turn.tasks[0]?.awaitingReview).toBe(true);
    expect(turn.tasks[0]?.currentRunId).toBeNull();
    expect(turn.tasks[0]?.notes[0]?.body.value).toContain('Ready for review.');
  });

  it('leaves the run and its task alone when the turn is over by the time the hooks have answered', async () => {
    const turn = turning({ task: claimedByTheRun(), endsMeanwhile: true });

    await turn.take(handingOver('deploy'));

    expect(turn.hookCalls).toHaveLength(1);
    expect(turn.tasks).toEqual([]);
    expect(turn.runs.finish).not.toHaveBeenCalled();
    expect(turn.runs.keep).not.toHaveBeenCalled();
  });

  it('leaves the question of a stopped run to people, whatever it handed over', async () => {
    for (const next of ['deploy', 'review', 'done', '']) {
      const turn = turning({ task: claimedByTheRun() });

      await turn.take({ ...handingOver(next), stopRequested: true });

      expect(turn.tasks[0]?.pendingAsk?.stoppedAfter).toEqual(
        NotePosition.of(0),
      );
    }
  });

  it('finishes the run, recording nothing on the task, when its task let go of it (R3, R9)', async () => {
    const turn = turning({ task: null });

    await turn.take(reviewing);

    expect(turn.runs.finish).toHaveBeenCalledWith(RUN, 1);
    expect(turn.tasks).toEqual([]);
    expect(turn.hookCalls).toEqual([]);
  });

  describe('handing over', () => {
    it('calls the hooks before the task is handed over, saying where and what', async () => {
      const turn = turning({ task: claimedByTheRun() });

      await turn.take(handingOver('deploy'));

      expect(turn.hookCalls).toEqual([
        { on: 'handover.submitting', to: 'deploy', note: 'Ready for review.' },
      ]);
    });

    it('says nowhere where the run named no station', async () => {
      const turn = turning({ task: claimedByTheRun() });

      await turn.take(handingOver(''));

      expect(turn.hookCalls[0]).toMatchObject({ to: null });
    });

    it('puts the task to a person with the hook’s reason when a hook denies it', async () => {
      const turn = turning({
        task: claimedByTheRun(),
        decision: {
          kind: 'denied',
          reason: 'The hook core/qa denied the handover: tests are red.',
        },
      });

      await turn.take(handingOver('deploy'));

      expect(turn.tasks[0]?.awaitingReview).toBe(true);
      expect(turn.tasks[0]?.notes[0]?.body.value).toContain(
        'The hook core/qa denied the handover: tests are red.',
      );
      expect(turn.runs.keep).toHaveBeenCalledWith(RUN, 1);
      expect(
        turn.tasks[0]?.pullEvents().find((each) => each instanceof TaskAsked),
      ).toMatchObject({ runAsked: false });
    });

    it('says the run asked when it handed over for review and a hook denied that too', async () => {
      const turn = turning({
        task: claimedByTheRun(),
        decision: {
          kind: 'denied',
          reason: 'The hook core/qa denied the handover: tests are red.',
        },
      });

      await turn.take(handingOver('review'));

      expect(
        turn.tasks[0]?.pullEvents().find((each) => each instanceof TaskAsked),
      ).toMatchObject({ runAsked: true });
    });

    it('calls no hooks when the run failed, was stopped or handed over nothing', async () => {
      const failed = turning({ task: claimedByTheRun() });
      await failed.take(
        turnFacts({
          outcome: {
            exitCode: 1,
            failure: 'exited',
            message: 'boom',
            githubUnanswered: false,
            stopped: false,
          },
        }),
      );
      const stopped = turning({ task: claimedByTheRun() });
      await stopped.take(
        turnFacts({
          outcome: {
            exitCode: 130,
            failure: null,
            message: null,
            githubUnanswered: false,
            stopped: true,
          },
        }),
      );
      const silent = turning({ task: claimedByTheRun() });
      await silent.take(turnFacts());

      expect(failed.hookCalls).toEqual([]);
      expect(stopped.hookCalls).toEqual([]);
      expect(silent.hookCalls).toEqual([]);
    });
  });

  it('refuses a task that holds the run at a revision it has since moved on from', async () => {
    const moved = Task.rehydrate({
      ...claimedByTheRun(),
      revision: TaskRevision.of(3),
    });
    const turn = turning({ task: moved });

    await expect(turn.take(reviewing)).rejects.toThrow(InconsistentStateError);
  });
});
