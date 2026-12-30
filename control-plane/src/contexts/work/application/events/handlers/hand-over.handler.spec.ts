import type { RunFacts } from '@runs/application/ports/run-facts.port';
import type { RunEndedIntegrationEvent } from '@shared-kernel/application/integration-events/run-ended.integration-event';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { LineKey } from '@shared-kernel/domain/value-objects/line-key.vo';
import { LineName } from '@shared-kernel/domain/value-objects/line-name.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { StationKey } from '@shared-kernel/domain/value-objects/station-key.vo';
import { StationName } from '@shared-kernel/domain/value-objects/station-name.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { Tool } from '@shared-kernel/domain/value-objects/tool.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { HandOver } from '@work/application/events/handlers/hand-over.handler';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import { pullRequestChecks } from '@work/application/ports/pull-request-checks.fake-spec';
import type { PullRequestChecksPort } from '@work/application/ports/pull-request-checks.port';
import type { RunJournalReaderPort } from '@work/application/ports/run-journal-reader.port';
import {
  requestedBy,
  runEnded,
  runExhausted,
  runFailed,
  cannedJournalReadings as runJournalReadings,
  runStopped,
} from '@work/application/ports/runs.fake-spec';
import type {
  TaskPlacement,
  TaskPlacementsPort,
} from '@work/application/ports/task-placements.port';
import { ClaimEvidence } from '@work/application/services/claim-evidence.service';
import type { TaskDispatching } from '@work/application/services/dispatch-task.service';
import { RunEndedFacts } from '@work/application/services/run-ending-reactions';
import { RunRouting } from '@work/application/services/run-routing.service';
import { WorkRequesters } from '@work/application/services/work-requesters';
import { Task } from '@work/domain/aggregates/task.aggregate';
import { TaskAsked } from '@work/domain/events/task-asked.event';
import type { TaskRepository } from '@work/domain/repositories/task.repository';
import { HandoverFor } from '@work/domain/services/handover-for';
import { ApprovalNeeded } from '@work/domain/value-objects/approval-needed.vo';
import { ApprovalSubject } from '@work/domain/value-objects/approval-subject.vo';
import { Handover } from '@work/domain/value-objects/handover.vo';
import { HoldId } from '@work/domain/value-objects/hold-id.vo';
import {
  lineMapOf,
  routesOf,
  stationOf,
} from '@work/domain/value-objects/line-map.fake-spec';
import type { LineMap } from '@work/domain/value-objects/line-map.vo';
import { NotePosition } from '@work/domain/value-objects/note-position.vo';
import { PullRequestChecks } from '@work/domain/value-objects/pull-request-checks.vo';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { TaskRank } from '@work/domain/value-objects/task-rank.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { everybodyActs } from '@work/domain/value-objects/team-actors.fake-spec';
import { TeamMembers } from '@work/domain/value-objects/team-members.vo';
import { TeamStanding } from '@work/domain/value-objects/team-standing.vo';
import { ToolCall } from '@work/domain/value-objects/tool-call.vo';
import { ToolInputs } from '@work/domain/value-objects/tool-inputs.vo';
import { Voice } from '@work/domain/value-objects/voice.vo';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const MEMBER = TeamStanding.of({
  seesTeam: true,
  actsOnTeam: true,
  memberOfTeam: true,
});

const NOW = new Date('2026-08-28T12:00:00.000Z');
const clock: ClockPort = { now: () => NOW, sleep: async () => {} };

const at = (
  id: string,
  name: string,
  position: number,
  harness?: HarnessId,
  ends = false,
  passesTo: readonly string[] = [],
  tools: readonly Tool[] = [],
) =>
  stationOf({
    id: StationId.of(id),
    key: StationKey.of(name.toLowerCase().split(' ').join('-')),
    name: StationName.of(name),
    position,
    color: '#a3a8b0',
    harness,
    routes: routesOf({ ends, stations: passesTo.map(StationId.of) }),
    kind:
      position === 0 ? 'backlog' : name === 'Completed' ? 'completed' : 'work',
    tools,
  });

const line = (triageTools: readonly Tool[] = []) =>
  lineMapOf({
    id: LineId.of('line_1'),
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TeamId.of('team_1'),
    key: LineKey.of('default'),
    name: LineName.of('Default'),
    stations: [
      at('station_0', 'Backlog', 0),
      at(
        'station_1',
        'Triage',
        1,
        HarnessId.of('dev'),
        true,
        ['station_2'],
        triageTools,
      ),
      at('station_2', 'Spec', 2, HarnessId.of('dev')),
      at('station_4', 'Build', 3, HarnessId.of('dev')),
      at('station_3', 'Completed', 4),
    ],
  });

const task = (runId = 'run_1') =>
  Task.add({
    line: line(),
    at: StationId.of('station_1'),
    title: TaskTitle.of('Fix the queue'),
    rank: TaskRank.of('i'),
    createdBy: UserId.of('user_1'),
    now: NOW,
    newId: () => 'task_1',
  }).assignRun(RunId.of(runId), line());

const LATER = new Date(NOW.getTime() + 120_000);

const IN_TASK = requestedBy.task('task_1', 0);

const ENDED = {
  requester: IN_TASK,
  claimedBy: 'runner_1',
  endedAt: NOW.toISOString(),
};

interface Reported {
  readonly next?: string;
  readonly note?: string;
  readonly session?: string;
  readonly suggest?: string;
}

const run = (failed: boolean, reported: Reported = {}) =>
  (failed ? runFailed : runEnded)({
    ...ENDED,
    session: reported.session ?? null,
    report:
      reported.next === undefined && reported.note === undefined
        ? null
        : {
            next: (reported.next ?? '') || null,
            note: (reported.note ?? '') || null,
            suggest: reported.suggest ?? null,
            files: [],
          },
  });

const stoppedRun = () => runStopped(ENDED);

const exhausted = () =>
  runExhausted({
    requester: IN_TASK,
    failure: 'runner-lost',
    endedAt: LATER.toISOString(),
  });

const timedOut = () =>
  runExhausted({
    requester: IN_TASK,
    failure: 'timed-out',
    endedAt: NOW.toISOString(),
  });

let saved: Task | undefined;

const tasks = (found: Task | null = task()) =>
  ({
    add: vi.fn(),
    save: vi.fn(async (each: Task) => {
      saved = each;
    }),
    find: vi.fn(async () => found),
    findUnchanging: vi.fn(),
    findToChange: vi.fn(),
    remove: vi.fn(),
    placementsAt: vi.fn(async () => []),
    findByCorrelation: vi.fn(async () => []),
    owningPullRequest: vi.fn(async () => null),
    reviewingPullRequest: vi.fn(async () => null),
    reviewsOf: vi.fn(async () => []),
    holdingMark: vi.fn(async () => []),
    settingUpFor: vi.fn(async () => null),
    settingUpIn: vi.fn(async () => []),
    settingUp: vi.fn(async () => []),
    withTurnAnsweredBetween: vi.fn(async () => []),
    withAgentAnswerDueBefore: vi.fn(),
    awaitingConnection: vi.fn(async () => []),
    waitingOnPullRequestsOpenedBefore: vi.fn(async () => []),
    pushedWithoutPullRequestBetween: vi.fn(async () => []),
    startingFrom: vi.fn(async () => []),
    linkedTo: vi.fn(async () => []),
    blockersAmong: vi.fn(async () => []),
    onBranch: vi.fn(async () => null),
  }) satisfies TaskRepository & TaskPlacementsPort;

const lines = () =>
  ({
    find: vi.fn(async () => line()),
    findByStation: vi.fn(async () => line()),
    ofWorkspace: vi.fn(async () => []),
    ofTeam: vi.fn(async () => []),
    candidate: vi.fn(),
  }) satisfies LineMapsPort;

const dispatch: TaskDispatching = {
  runIdFor: async () => RunId.of('run_2'),
};

const handOver = async (
  ended = run(false),
  stored: TaskRepository & TaskPlacementsPort = tasks(),
  lastWords: string | null = null,
  checks: PullRequestChecksPort = pullRequestChecks(),
  maps: LineMapsPort = lines(),
  stopRequested = false,
) => {
  const routing = new RunRouting(stored, dispatch, clock, checks);
  const journals = partial<RunJournalReaderPort>({
    attemptsOfRun: async () => [],
  });
  const readings = runJournalReadings({ lastWordsIn: () => lastWords });
  const handler = new HandOver(
    stored,
    maps,
    routing,
    journals,
    readings,
    new ClaimEvidence(journals, readings),
    {
      of: async (runIds) =>
        runIds.map((runId) => partial<RunFacts>({ runId, stopRequested })),
    },
  );
  if (ended.handsOver) {
    return routedAsItsTurn(
      ended,
      stored,
      routing,
      lastWords,
      await maps.findByStation(StationId.of('station_1')),
    );
  }

  return handler.onRunEnded(ended);
};

const routedAsItsTurn = async (
  ended: RunEndedIntegrationEvent,
  stored: TaskRepository,
  routing: RunRouting,
  lastWords: string | null,
  map: LineMap | null,
) => {
  const runId = RunId.of(ended.runId);
  const taskId = WorkRequesters.taskOf(ended.requester);
  const task = taskId ? await stored.find(taskId) : null;

  if (!task?.hasCurrentRun(runId)) {
    return;
  }

  const handover = HandoverFor.after({
    outcome: RunEndedFacts.result(ended),
    handover: RunEndedFacts.handover(ended),
    line: map,
    currentStation: task.stationId,
    lastWords: ended.report ? null : lastWords,
  });
  const session = RunEndedFacts.session(ended);
  const recorded = session
    ? task.recordSession(
        runId,
        session,
        nonEmpty(ended.claimedBy) ? RunnerId.of(ended.claimedBy) : null,
      )
    : task;

  await stored.save(await routing.routed(handover, recorded, map, runId));
};

beforeEach(() => {
  saved = undefined;
});

describe('HandOver', () => {
  it('asks a person about a run that finished without a handover', async () => {
    await handOver();

    expect(saved?.awaitingReview).toBe(true);
    expect(saved?.currentRunId).toBeNull();
    expect(saved?.notes.map((each) => each.body.value)).toEqual([
      'The run finished without saying where the task should go next.',
    ]);
  });

  it('puts the last words of a run without a handover to the person, and says what it waits for', async () => {
    await handOver(run(false), tasks(), 'Here is a draft you can use.');

    expect(saved?.awaitingReview).toBe(true);
    expect(saved?.notes.map((each) => each.body.value)).toEqual([
      'The run finished without saying where the task should go next.\n\nHere is a draft you can use.',
    ]);
  });

  it('asks a person about a run that failed, and says why', async () => {
    await handOver(run(true));

    expect(saved?.awaitingReview).toBe(true);
    expect(saved?.notes[0]?.body.value).toContain('The run failed');
    expect(saved?.notes[0]?.form).toBe('failure');
    expect(saved?.notes[0]?.failure).toMatchObject({
      source: 'run',
      code: 'exited',
      occurrences: 1,
    });
  });

  it('asks a person about a finished run whose task is on no line', async () => {
    await handOver(run(false), tasks(), null, pullRequestChecks(), {
      ...lines(),
      find: async () => null,
      findByStation: async () => null,
    });

    expect(saved?.awaitingReview).toBe(true);
    expect(saved?.currentRunId).toBeNull();
  });

  it('asks nobody about a failed run whose task moved on', async () => {
    await handOver(run(true), tasks(task('run_9')));

    expect(saved).toBeUndefined();
  });

  it('does not hand over a task whose current run took a revision it has since moved on from', async () => {
    const stale = runFailed({
      ...ENDED,
      requester: requestedBy.task('task_1', 3),
    });

    await expect(handOver(stale)).rejects.toThrow(InconsistentStateError);

    expect(saved).toBeUndefined();
  });

  it('keeps a failure on a finished task from the inbox', async () => {
    const finished = task().finishHere(RunId.of('run_1'), line(), {
      line: null,
      body: TaskNoteBody.of('Done by hand.'),
      at: NOW,
      voice: Voice.station(RunId.of('run_1')),
    });

    await handOver(run(true), tasks(finished));

    expect(saved).toBeUndefined();
  });

  it('brings a stopped run back to the person rather than advancing it', async () => {
    await handOver(stoppedRun());

    expect(saved?.awaitingReview).toBe(true);
    expect(saved?.currentRunId).toBeNull();
    expect(saved?.notes[0]?.body.value).toContain(
      'A person stopped the run. The task is back with you.',
    );
    expect(
      saved?.pullEvents().find((each) => each instanceof TaskAsked),
    ).toMatchObject({ runAsked: false });
    expect(saved?.pendingAsk?.stoppedAfter).toEqual(NotePosition.of(0));
  });

  it('leaves a run that failed after a person stopped it to people, and no other one', async () => {
    const failing = (stopRequested: boolean) =>
      handOver(
        run(true),
        tasks(),
        null,
        pullRequestChecks(),
        lines(),
        stopRequested,
      );

    await failing(true);

    expect(saved?.pendingAsk).toMatchObject({
      form: 'failure',
      stoppedAfter: NotePosition.of(0),
    });

    await failing(false);

    expect(saved?.pendingAsk?.stoppedAfter).toBeNull();
  });

  it('says the run asked when it put the task to a person itself', async () => {
    await handOver(run(false, { next: 'review', note: 'Which bucket?' }));

    expect(
      saved?.pullEvents().find((each) => each instanceof TaskAsked),
    ).toMatchObject({ runAsked: true });
  });

  it('closes a task that the run handed over as done', async () => {
    await handOver(run(false, { next: 'done', note: 'Pull request opened.' }));

    expect(saved?.finished).toBe(true);
    expect(saved?.awaitingReview).toBe(false);
    expect(saved?.currentRunId).toBeNull();
    expect(saved?.notes[0]?.body.value).toBe('Pull request opened.');
  });

  describe('for a task whose pull request is open', () => {
    const PR = PullRequestUrl.of('https://github.com/acme/widgets/pull/61');
    const opened = () =>
      task().recordPullRequest(RunId.of('run_1'), PR, NOW, line());
    const reading = (state: 'passing' | 'pending' | 'failing') => {
      const checks = pullRequestChecks([
        PullRequestChecks.of({
          pullRequest: PR,
          state,
          failed: state === 'failing' ? ['api / test'] : [],
        }),
      ]);

      return { ...checks, onHeads: vi.fn(checks.onHeads) };
    };

    it('finishes the task where the checks on the head pass or still run', async () => {
      for (const state of ['passing', 'pending'] as const) {
        await handOver(
          run(false, { next: 'done', note: 'Reviewed.' }),
          tasks(opened()),
          null,
          reading(state),
        );

        expect(saved?.finished).toBe(true);
      }
    });

    it('puts to a person a run that hands it over as done while checks fail on the head, and says which', async () => {
      const checks = reading('failing');

      await handOver(
        run(false, { next: 'done', note: 'Reviewed. Merges cleanly.' }),
        tasks(opened()),
        null,
        checks,
      );

      expect(checks.onHeads).toHaveBeenCalledWith(
        expect.objectContaining({ value: 'ws_1' }),
        [PR],
      );
      expect(saved?.finished).toBe(false);
      expect(saved?.awaitingReview).toBe(true);
      expect(saved?.currentRunId).toBeNull();
      expect(saved?.notes[0]?.body.value).toBe(
        "The run handed over the task as done. Checks fail on the head of its pull request https://github.com/acme/widgets/pull/61 (api / test), so the task did not finish. If the failure is outside the change, for example a flaky test, re-run the checks. Otherwise answer the task to have the station fix it.\n\nThe run's note:\n\nReviewed. Merges cleanly.",
      );
    });

    it('puts to a person a run that hands it over as done where the checks on the head could not be read', async () => {
      await handOver(
        run(false, { next: 'done', note: 'Reviewed.' }),
        tasks(opened()),
        null,
        { onHeads: async () => [] },
      );

      expect(saved?.finished).toBe(false);
      expect(saved?.awaitingReview).toBe(true);
      expect(saved?.notes[0]?.body.value).toContain(
        'Spotlight could not read the checks on the head of its pull request https://github.com/acme/widgets/pull/61, so the task did not finish.',
      );
    });

    it('reads no checks for a run that passes the task on', async () => {
      const checks = reading('failing');

      await handOver(
        run(false, { next: 'spec', note: 'Needs a spec.' }),
        tasks(opened()),
        null,
        checks,
      );

      expect(checks.onHeads).not.toHaveBeenCalled();
    });
  });

  describe('at a station that opens pull requests', () => {
    const OPENING = line([Tool.of('pull-request')]);
    const routed = (given: Task) =>
      new RunRouting(tasks(given), dispatch, clock, pullRequestChecks()).routed(
        HandoverFor.resolve(
          Handover.of({ next: 'done', note: 'The change is sound.' }),
          OPENING,
          given.stationId,
        ),
        given,
        OPENING,
        RunId.of('run_1'),
      );

    it('puts to a person a run that hands it over as done without opening a pull request', async () => {
      const after = await routed(task());

      expect(after.finished).toBe(false);
      expect(after.awaitingReview).toBe(true);
      expect(after.currentRunId).toBeNull();
      expect(after.notes[0]?.body.value).toBe(
        "The run handed over the task as done without opening a pull request, so the task did not finish. Answer the task to have Triage open one, or close it if nothing needs to land.\n\nThe run's note:\n\nThe change is sound.",
      );
    });

    it('leaves it to the person who drives the run whether a pull request is needed', async () => {
      const by = UserId.of('user_1');
      const driven = task('run_0')
        .heldOnMessage(
          null,
          {
            id: HoldId.of('hold_1'),
            members: TeamMembers.of([by]),
            line: OPENING,
            currentRunStarted: true,
            at: NOW,
          },
          {
            line: null,
            body: TaskNoteBody.of('Look into the queue first.'),
            at: NOW,
            voice: Voice.person(by),
          },
          StationId.of('station_1'),
          { person: by, team: MEMBER, actors: everybodyActs },
        )
        .assignRun(RunId.of('run_1'), OPENING);
      const after = await routed(driven);

      expect(driven.drivenByAPerson(RunId.of('run_1'))).toBe(true);
      expect(after.finished).toBe(false);
      expect(after.notes[after.notes.length - 1]?.body.value).toBe(
        'The change is sound.',
      );
    });

    it('finishes the task once it has a pull request', async () => {
      const after = await routed(
        task().recordPullRequest(
          RunId.of('run_1'),
          PullRequestUrl.of('https://github.com/acme/widgets/pull/7'),
          NOW,
          OPENING,
        ),
      );

      expect(after.finished).toBe(true);
    });
  });

  describe('for a task whose pull request closed', () => {
    const PR = PullRequestUrl.of('https://github.com/acme/widgets/pull/40');
    const closed = (merged: boolean) =>
      task()
        .recordPullRequest(RunId.of('run_1'), PR, NOW, line())
        .pullRequestClosed(
          PR,
          NOW,
          { line: null, ranksAtHeldMove: [] },
          merged,
        );

    it('puts to a person a run that hands it over as done where its pull request was closed without merging, and says why', async () => {
      await handOver(
        run(false, { next: 'done', note: 'PR: …/pull/40. Merges cleanly.' }),
        tasks(closed(false)),
      );

      expect(saved?.finished).toBe(false);
      expect(saved?.awaitingReview).toBe(true);
      expect(saved?.currentRunId).toBeNull();
      expect(saved?.notes[0]?.body.value).toBe(
        "The run handed over the task as done. Its pull request https://github.com/acme/widgets/pull/40 was closed without merging, and no open or merged pull request took its place, so the task did not finish. Reopen the pull request, or answer the task to have the station open a new one.\n\nThe run's note:\n\nPR: …/pull/40. Merges cleanly.",
      );
    });

    it('puts it to a person where one repository merged and another’s pull request was closed without merging', async () => {
      const docs = PullRequestUrl.of('https://github.com/acme/docs/pull/3');

      await handOver(
        run(false, { next: 'done', note: 'Merged.' }),
        tasks(
          closed(true)
            .recordPullRequest(RunId.of('run_1'), docs, NOW, line())
            .pullRequestClosed(docs, NOW, { line: null, ranksAtHeldMove: [] }),
        ),
      );

      expect(saved?.finished).toBe(false);
      expect(saved?.notes[0]?.body.value).toContain(
        'Its pull request https://github.com/acme/docs/pull/3 was closed without merging',
      );
    });

    it('finishes it where its pull request merged', async () => {
      await handOver(
        run(false, { next: 'done', note: 'Merged.' }),
        tasks(closed(true)),
      );

      expect(saved?.finished).toBe(true);
    });

    it('finishes it where a new pull request is open beside the closed one', async () => {
      await handOver(
        run(false, { next: 'done', note: 'Opened #48.' }),
        tasks(
          closed(false).recordPullRequest(
            RunId.of('run_1'),
            PullRequestUrl.of('https://github.com/acme/widgets/pull/48'),
            NOW,
            line(),
          ),
        ),
      );

      expect(saved?.finished).toBe(true);
    });
  });

  it('puts to a person a run that suggests closing the task', async () => {
    await handOver(
      run(false, {
        next: 'review',
        note: 'The queue already retries.',
        suggest: 'done',
      }),
    );

    expect(saved?.awaitingReview).toBe(true);
    expect(saved?.finished).toBe(false);
    expect(saved?.notes[0]).toMatchObject({
      kind: 'asked',
      suggestsClosing: true,
    });
  });

  it('names the station the note came from', async () => {
    await handOver();

    expect(saved?.notes[0]?.station?.value).toBe('Triage');
  });

  it('leaves a task alone once another run has taken it', async () => {
    await handOver(run(false), tasks(task('run_9')));

    expect(saved).toBeUndefined();
  });

  it('leaves a run with no task of its own alone', async () => {
    const loose = runEnded({
      ...ENDED,
      requester: {
        owner: 'workspace',
        kind: 'spec',
        id: 'run_1',
        token: null,
        team: null,
      },
    });

    await handOver(loose);

    expect(saved).toBeUndefined();
  });

  it('asks a person about a run nobody ever finished', async () => {
    await handOver(exhausted());

    expect(saved?.awaitingReview).toBe(true);
    expect(saved?.notes[0]?.body.value).toContain('3 attempts');
    expect(saved?.notes[0]?.failure?.code).toBe('runner-lost');
  });

  it('names the run’s last failure when it used all its attempts after timing out', async () => {
    await handOver(timedOut());

    expect(saved?.notes[0]?.body.value).toContain('3 attempts');
    expect(saved?.notes[0]?.failure?.code).toBe('timed-out');
  });

  it('hands over even where the task has since gone missing', async () => {
    await expect(handOver(run(false), tasks(null))).resolves.toBeUndefined();
  });
  it('remembers the conversation the run worked in', async () => {
    await handOver(run(false, { session: 'session_1' }));

    expect(saved?.session?.value).toBe('session_1');
    expect(saved?.awaitingReview).toBe(true);
  });

  it('leaves the task without one when the runner reported none', async () => {
    await handOver();

    expect(saved?.session).toBeNull();
  });

  describe('a run that ends while its task waits on a person', () => {
    const asked = () =>
      task().putToAPerson(RunId.of('run_1'), {
        line: null,
        body: TaskNoteBody.of('Approve linear.comment?'),
        at: NOW,
        voice: Voice.station(RunId.of('run_1')),
      });

    it('releases the task, still asked, when the waiting run is stopped', async () => {
      await handOver(stoppedRun(), tasks(asked()));

      expect(saved?.currentRunId).toBeNull();
      expect(saved?.awaitingReview).toBe(true);
      expect(saved?.notes).toHaveLength(1);
      expect(saved?.pendingAsk?.stoppedAfter).toEqual(NotePosition.of(0));
    });

    it('never finishes or passes on a task whose question is still open', async () => {
      await handOver(
        run(false, { next: 'done', note: 'Done.' }),
        tasks(asked()),
      );

      expect(saved?.finished).toBe(false);
      expect(saved?.stationId).toEqual(StationId.of('station_1'));
      expect(saved?.currentRunId).toBeNull();
      expect(saved?.awaitingReview).toBe(true);
    });

    const deferredWhileAsked = () =>
      asked().deferMove(line(), StationId.of('station_4'), {
        line: null,
        body: TaskNoteBody.of('The checks failed on the pull request.'),
        at: NOW,
        voice: Voice.world(),
      });

    it.each([
      ['is stopped', stoppedRun],
      [
        'hands over the task as done',
        () => run(false, { next: 'done', note: 'Done.' }),
      ],
      ['fails', () => run(true)],
    ])(
      'moves the task where a move was deferred to while it waited, when the waiting run %s',
      async (_, ending) => {
        await handOver(ending(), tasks(deferredWhileAsked()));

        expect(saved?.stationId).toEqual(StationId.of('station_4'));
        expect(saved?.awaitingReview).toBe(false);
        expect(saved?.currentRunId).toEqual(RunId.of('run_2'));
        expect(saved?.notes[2]?.body.value).toMatch(
          /^Moved to Build when the run ended\. An event arrived while the run was in progress\./,
        );
      },
    );

    it('adds a failure to the open question, and detaches the task from its run', async () => {
      await handOver(run(true), tasks(asked()));

      expect(saved?.currentRunId).toBeNull();
      expect(saved?.notes[1]?.form).toBe('failure');
    });
  });

  describe('a move deferred while the run was in progress', () => {
    const deferred = (to = 'station_4') =>
      task().deferMove(line(), StationId.of(to), {
        line: null,
        body: TaskNoteBody.of('The checks failed on the pull request.'),
        at: NOW,
        voice: Voice.world(),
      });

    const handingOver = (next: string) =>
      run(false, { next, note: 'Over to you.' });

    const endings: readonly [string, () => RunEndedIntegrationEvent, string][] =
      [
        ['hands over nothing', () => run(false), 'words'],
        ['asks a person', () => handingOver('review'), 'words'],
        ['hands over the task as done', () => handingOver('done'), 'words'],
        ['fails', () => run(true), 'failure'],
        ['is stopped', stoppedRun, 'words'],
        ['is never finished', exhausted, 'failure'],
      ];

    const MOVED =
      'Moved to Build when the run ended. An event arrived while the run was in progress.';

    it.each(endings)(
      'moves the task where it was deferred to when the run %s',
      async (_, ending, form) => {
        await handOver(ending(), tasks(deferred()));

        expect(saved?.stationId).toEqual(StationId.of('station_4'));
        expect(saved?.awaitingReview).toBe(false);
        expect(saved?.finished).toBe(false);
        expect(saved?.currentRunId).toEqual(RunId.of('run_2'));
        expect(saved?.notes.map((each) => [each.kind, each.form])).toEqual([
          ['message', 'words'],
          ['passed', form],
        ]);
        expect(saved?.notes[1]?.body.value).toMatch(new RegExp(`^${MOVED}`));
        expect(saved?.deferredMoveTo).toBeNull();
      },
    );

    it.each(endings)(
      'leaves the task where it is when the run %s with nothing deferred',
      async (_, ending) => {
        await handOver(ending());

        expect(saved?.stationId).toEqual(StationId.of('station_1'));
        expect(saved?.currentRunId).toBeNull();
      },
    );

    it('puts the task first at the station it was deferred to, and last at one the run passes it to', async () => {
      const queued = (found: Task) => ({
        ...tasks(found),
        placementsAt: async () => [
          partial<TaskPlacement>({ rank: TaskRank.of('g') }),
          partial<TaskPlacement>({ rank: TaskRank.of('t') }),
        ],
      });

      await handOver(run(true), queued(deferred()));
      expect(present(saved).rank.value < 'g').toBe(true);

      await handOver(handingOver('spec'), queued(task()));
      expect(present(saved).rank.value > 't').toBe(true);
    });

    const approvedMidRun = () => {
      const asked = deferred().clearFor(
        ApprovalSubject.toolCall(
          ToolCall.of(Tool.of('linear.comment'), ToolInputs.of({ body: 'x' })),
        ),
        ApprovalNeeded.of('linear.comment', 'It posts publicly.'),
        {
          line: null,
          body: TaskNoteBody.of('Approve linear.comment?'),
          at: NOW,
          voice: Voice.station(RunId.of('run_1')),
        },
        RunId.of('run_1'),
        null,
      ).task;

      return asked.answerAs(
        { person: UserId.of('user_1'), team: MEMBER, actors: everybodyActs },
        NotePosition.of(1),
        {
          line: null,
          body: TaskNoteBody.of('Approved.'),
          at: NOW,
          voice: Voice.person(UserId.of('user_1')),
        },
        'approved',
      );
    };

    it.each([
      ['hands over the task as done', () => handingOver('done')],
      ['asks a person', () => handingOver('review')],
    ])(
      'moves the task where it was deferred to across a tool approval granted mid-run, when the run %s',
      async (_, ending) => {
        await handOver(ending(), tasks(approvedMidRun()));

        expect(saved?.stationId).toEqual(StationId.of('station_4'));
        expect(saved?.awaitingReview).toBe(false);
        expect(saved?.notes[3]?.body.value).toMatch(new RegExp(`^${MOVED}`));
      },
    );

    it('drops the deferred move when the run passes the task on', async () => {
      await handOver(handingOver('spec'), tasks(deferred()));

      expect(saved?.stationId).toEqual(StationId.of('station_2'));
      expect(saved?.currentRunId).toEqual(RunId.of('run_2'));
      expect(saved?.deferredMoveTo).toBeNull();
    });

    it('passes the task on as before with nothing deferred', async () => {
      await handOver(handingOver('spec'));

      expect(saved?.stationId).toEqual(StationId.of('station_2'));
      expect(saved?.currentRunId).toEqual(RunId.of('run_2'));
    });

    it('keeps the run’s own words on the task when a deferred move takes it on', async () => {
      await handOver(handingOver('review'), tasks(deferred()));

      expect(saved?.notes[1]?.body.value).toBe(`${MOVED}\n\nOver to you.`);
      expect(saved?.notes[1]?.voice.run).toEqual(RunId.of('run_1'));
    });

    it('tells nobody it is back with them when a deferred move takes a stopped run’s task on', async () => {
      await handOver(stoppedRun(), tasks(deferred()));

      expect(saved?.notes[1]?.body.value).toBe(
        `${MOVED}\n\nA person stopped the run.`,
      );
    });

    it('keeps a failed run’s failure where a deferred move takes its task on', async () => {
      await handOver(run(true), tasks(deferred()));

      expect(saved?.notes[1]?.failure).toMatchObject({
        source: 'run',
        code: 'exited',
      });
      expect(saved?.notes[1]?.body.value).toContain('The run failed');
    });

    it.each(endings)(
      'ends as the run handed over where the station deferred to has left the line, when the run %s',
      async (_, ending) => {
        await handOver(ending(), tasks(deferred('station_gone')));

        expect(saved?.stationId).toEqual(StationId.of('station_1'));
        expect(saved?.currentRunId).toBeNull();
        expect(saved?.notes[1]?.kind).not.toBe('message');
      },
    );

    it('finishes the task that the run handed over as done where the station deferred to has left the line', async () => {
      await handOver(handingOver('done'), tasks(deferred('station_gone')));

      expect(saved?.finished).toBe(true);
      expect(saved?.notes[1]?.body.value).toBe('Over to you.');
    });
  });
});
