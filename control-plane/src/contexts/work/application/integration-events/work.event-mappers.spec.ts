import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { CheckoutHead } from '@shared-kernel/domain/value-objects/checkout-head.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import type { RunFailureCode } from '@shared-kernel/domain/value-objects/run-failure-code';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { StationKey } from '@shared-kernel/domain/value-objects/station-key.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { WORK_EVENT_MAPPERS } from '@work/application/integration-events/work.event-mappers';
import { ChatStarted } from '@work/domain/events/chat-started.event';
import { DispatchBriefed } from '@work/domain/events/dispatch-briefed.event';
import { DispatchEnded } from '@work/domain/events/dispatch-ended.event';
import { DispatchSuperseded } from '@work/domain/events/dispatch-superseded.event';
import { InboxRequestOpened } from '@work/domain/events/inbox-request-opened.event';
import { InboxRequestReopened } from '@work/domain/events/inbox-request-reopened.event';
import { LineResumed } from '@work/domain/events/line-resumed.event';
import { NoticeRaised } from '@work/domain/events/notice-raised.event';
import { NoticeReopened } from '@work/domain/events/notice-reopened.event';
import { PullRequestOpened } from '@work/domain/events/pull-request-opened.event';
import { PullRequestReviewTaken } from '@work/domain/events/pull-request-review-taken.event';
import { TaskActedOn } from '@work/domain/events/task-acted-on.event';
import { TaskAgentAnswerCorrected } from '@work/domain/events/task-agent-answer-corrected.event';
import { TaskAnsweredByAgent } from '@work/domain/events/task-answered-by-agent.event';
import { TaskAskLeftToPeople } from '@work/domain/events/task-ask-left-to-people.event';
import { TaskAsked } from '@work/domain/events/task-asked.event';
import { TaskFailed } from '@work/domain/events/task-failed.event';
import { TaskFinished } from '@work/domain/events/task-finished.event';
import { TaskHeld } from '@work/domain/events/task-held.event';
import { TaskMoved } from '@work/domain/events/task-moved.event';
import { TaskOpened } from '@work/domain/events/task-opened.event';
import { TaskPassed } from '@work/domain/events/task-passed.event';
import { TaskQuestionTaken } from '@work/domain/events/task-question-taken.event';
import { TaskRunDetached } from '@work/domain/events/task-run-detached.event';
import { TaskRunEnded } from '@work/domain/events/task-run-ended.event';
import { TaskTurnAwaited } from '@work/domain/events/task-turn-awaited.event';
import { AwaitedTurn } from '@work/domain/value-objects/awaited-turn.vo';
import { BriefedMemories } from '@work/domain/value-objects/briefed-memories.vo';
import { CalledTool } from '@work/domain/value-objects/called-tool.vo';
import { ChatId } from '@work/domain/value-objects/chat-id.vo';
import {
  DispatchEnding,
  type DispatchOutcome,
} from '@work/domain/value-objects/dispatch-ending.vo';
import { HoldId } from '@work/domain/value-objects/hold-id.vo';
import { InboxRequestId } from '@work/domain/value-objects/inbox-request-id.vo';
import { NotePosition } from '@work/domain/value-objects/note-position.vo';
import { NoticeId } from '@work/domain/value-objects/notice-id.vo';
import { TaskFailure } from '@work/domain/value-objects/task-failure.vo';
import { describe, expect, it } from 'vitest';

const RECORDED_AT = new Date('2026-10-02T09:30:00.000Z');

const published = (event: DomainEvent) =>
  WORK_EVENT_MAPPERS.filter((each) => each.from === event.kind).flatMap(
    (each) => {
      const mapped = each.map(event, RECORDED_AT);

      return mapped ? [mapped] : [];
    },
  );

const dispatchEnded = (
  outcome: DispatchOutcome,
  failure: RunFailureCode | null = null,
  stopped = false,
  handsOver = outcome === 'completed' && !stopped,
) =>
  new DispatchEnded(
    RUN,
    WORKSPACE,
    TASK,
    StationId.of('station_1'),
    DispatchEnding.of({
      endedAt: RECORDED_AT,
      outcome,
      failure,
      stopped,
    }),
    'line',
    handsOver,
  );

const TASK = TaskId.of('task_1');
const WORKSPACE = WorkspaceId.of('ws_1');
const RUN = RunId.of('run_1');

describe('WORK_EVENT_MAPPERS', () => {
  it('publishes a task opening, on which team and line, by whom and when', () => {
    expect(
      published(
        new TaskOpened(
          TASK,
          WORKSPACE,
          TeamId.of('team_1'),
          LineId.of('line_1'),
          StationId.of('station_1'),
          UserId.of('user_1'),
          new Date('2026-09-26T09:00:00Z'),
          false,
        ),
      ),
    ).toEqual([
      {
        kind: 'work.task-opened.v1',
        taskId: 'task_1',
        workspaceId: 'ws_1',
        teamId: 'team_1',
        lineId: 'line_1',
        stationId: 'station_1',
        by: 'user_1',
        at: '2026-09-26T09:00:00.000Z',
      },
    ]);
  });

  it('publishes a pull request opening, and when', () => {
    expect(
      published(
        new PullRequestOpened(
          TASK,
          WORKSPACE,
          TeamId.of('team_1'),
          PullRequestUrl.of('https://github.com/acme/api/pull/1'),
          new Date('2026-09-26T09:00:00Z'),
        ),
      ),
    ).toEqual([
      {
        kind: 'work.pull-request-opened.v1',
        taskId: 'task_1',
        workspaceId: 'ws_1',
        teamId: 'team_1',
        url: 'https://github.com/acme/api/pull/1',
        at: '2026-09-26T09:00:00.000Z',
      },
    ]);
  });

  it('publishes the pull request a review task reviews', () => {
    expect(
      published(
        new PullRequestReviewTaken(
          TASK,
          WORKSPACE,
          TeamId.of('team_1'),
          PullRequestUrl.of('https://github.com/acme/api/pull/1'),
        ),
      ),
    ).toEqual([
      {
        kind: 'work.pull-request-review-taken.v1',
        taskId: 'task_1',
        workspaceId: 'ws_1',
        teamId: 'team_1',
        url: 'https://github.com/acme/api/pull/1',
      },
    ]);
  });

  it('publishes a run passing its task on to another station', () => {
    expect(
      published(
        new TaskPassed(
          TASK,
          WORKSPACE,
          RUN,
          StationId.of('station_1'),
          StationId.of('station_2'),
          new Date('2026-09-26T09:00:00Z'),
        ),
      ),
    ).toEqual([
      {
        kind: 'work.task-passed.v1',
        taskId: 'task_1',
        workspaceId: 'ws_1',
        runId: 'run_1',
        from: 'station_1',
        to: 'station_2',
        at: '2026-09-26T09:00:00.000Z',
      },
    ]);
  });

  it('publishes a task failure with its team, source, code and how often it repeated', () => {
    expect(
      published(
        new TaskFailed(
          TASK,
          WORKSPACE,
          TeamId.of('team_1'),
          StationId.of('station_1'),
          TaskFailure.fromHook('notify', 'loop').again().again(),
          null,
          new Date('2026-09-26T09:00:00Z'),
          'line',
        ),
      ),
    ).toEqual([
      {
        kind: 'work.task-failed.v1',
        taskId: 'task_1',
        workspaceId: 'ws_1',
        teamId: 'team_1',
        stationId: 'station_1',
        runId: null,
        source: 'hook:notify',
        code: 'loop',
        occurrences: 3,
        at: '2026-09-26T09:00:00.000Z',
        driver: 'line',
      },
    ]);
  });

  it.each([
    ['opened', InboxRequestOpened],
    ['reopened', InboxRequestReopened],
  ] as const)('publishes an inbox request that %s', (_, Opened) => {
    expect(
      published(
        new Opened(
          InboxRequestId.of('request_1'),
          WORKSPACE,
          TASK,
          new Date('2026-09-26T09:00:00Z'),
        ),
      ),
    ).toEqual([
      {
        kind: 'work.inbox-request-opened.v1',
        inboxRequestId: 'request_1',
        workspaceId: 'ws_1',
        taskId: 'task_1',
        at: '2026-09-26T09:00:00.000Z',
      },
    ]);
  });

  it.each([
    ['raised', NoticeRaised],
    ['reopened', NoticeReopened],
  ] as const)('publishes a notice that was %s', (_, Raised) => {
    expect(
      published(
        new Raised(
          NoticeId.of('notice_1'),
          WORKSPACE,
          TeamId.of('team_1'),
          null,
          new Date('2026-09-26T09:00:00Z'),
        ),
      ),
    ).toEqual([
      {
        kind: 'work.notice-raised.v1',
        noticeId: 'notice_1',
        workspaceId: 'ws_1',
        teamId: 'team_1',
        addressee: null,
        at: '2026-09-26T09:00:00.000Z',
      },
    ]);
  });

  it('publishes a task put to a person, when, which run asked, who drove it and whether it reports a failure', () => {
    expect(
      published(
        new TaskAsked(
          TASK,
          WORKSPACE,
          StationId.of('station_1'),
          null,
          new Date('2026-09-26T09:00:00Z'),
          RUN,
          'person',
          true,
        ),
      ),
    ).toEqual([
      {
        kind: 'work.task-asked.v1',
        taskId: 'task_1',
        workspaceId: 'ws_1',
        stationId: 'station_1',
        at: '2026-09-26T09:00:00.000Z',
        runId: 'run_1',
        driver: 'person',
        runAsked: true,
        agentFirst: false,
      },
    ]);
    expect(
      published(
        new TaskAsked(
          TASK,
          WORKSPACE,
          StationId.of('station_1'),
          null,
          new Date('2026-09-26T09:00:00Z'),
          null,
          'line',
          false,
        ),
      )[0],
    ).toEqual(expect.objectContaining({ runId: null, driver: 'line' }));
  });

  it('publishes which question an agent had first, left to people, or answered, which one a person took from it, and which answer a person corrected', () => {
    const askedAt = new Date('2026-12-29T09:00:00Z');
    const at = new Date('2026-12-29T09:05:00Z');
    const agent = AgentId.of('agent_juno');
    const facts = {
      taskId: 'task_1',
      workspaceId: 'ws_1',
      askedAt: '2026-12-29T09:00:00.000Z',
      at: '2026-12-29T09:05:00.000Z',
    };

    expect(
      [
        new TaskAsked(
          TASK,
          WORKSPACE,
          StationId.of('station_1'),
          null,
          askedAt,
          RUN,
          'line',
          true,
          true,
        ),
        new TaskAskLeftToPeople(
          TASK,
          WORKSPACE,
          agent,
          NotePosition.of(0),
          at,
          askedAt,
          'said-nothing',
        ),
        new TaskAskLeftToPeople(
          TASK,
          WORKSPACE,
          agent,
          NotePosition.of(0),
          at,
          askedAt,
          null,
        ),
        new TaskQuestionTaken(TASK, WORKSPACE, askedAt, at),
        new TaskAnsweredByAgent(TASK, WORKSPACE, agent, askedAt, at),
        new TaskAgentAnswerCorrected(TASK, WORKSPACE, agent, askedAt, at),
      ].flatMap(published),
    ).toEqual([
      expect.objectContaining({ kind: 'work.task-asked.v1', agentFirst: true }),
      {
        kind: 'work.task-ask-left-to-people.v1',
        ...facts,
        because: 'said-nothing',
      },
      { kind: 'work.task-ask-left-to-people.v1', ...facts },
      { kind: 'work.task-question-taken.v1', ...facts },
      { kind: 'work.task-answered-by-agent.v1', ...facts },
      { kind: 'work.task-agent-answer-corrected.v1', ...facts },
    ]);
  });

  it('publishes the turn a task waits on a person for, and whether it hands the work over', () => {
    expect(
      published(
        new TaskTurnAwaited(TASK, WORKSPACE, AwaitedTurn.of(RUN, 2), true),
      ),
    ).toEqual([
      {
        kind: 'work.task-turn-awaited.v1',
        taskId: 'task_1',
        workspaceId: 'ws_1',
        runId: 'run_1',
        attempt: 2,
        handsOver: true,
      },
    ]);
  });

  it.each([
    new TaskRunEnded(TASK, WORKSPACE, RUN),
    new TaskRunDetached(TASK, WORKSPACE, RUN),
  ])('publishes that a task let go of a run ($kind)', (event) => {
    expect(published(event)).toEqual([
      {
        kind: 'work.task-run-released.v1',
        taskId: 'task_1',
        workspaceId: 'ws_1',
        runId: 'run_1',
      },
    ]);
  });

  it('publishes who started a chat, on which team and when', () => {
    expect(
      published(
        new ChatStarted(
          ChatId.of('chat_1'),
          WORKSPACE,
          TeamId.of('team_1'),
          UserId.of('user_1'),
          UserId.of('user_1'),
          new Date('2026-09-26T09:00:00Z'),
        ),
      ),
    ).toEqual([
      {
        kind: 'work.chat-started.v1',
        chatId: 'chat_1',
        workspaceId: 'ws_1',
        teamId: 'team_1',
        by: 'user_1',
        at: '2026-09-26T09:00:00.000Z',
      },
    ]);
  });

  it('publishes a task moving between stations by their keys, and when', () => {
    expect(
      published(
        new TaskMoved(
          TASK,
          WORKSPACE,
          {
            id: StationId.of('station_implementation'),
            key: StationKey.of('implementation'),
          },
          {
            id: StationId.of('station_code_review'),
            key: StationKey.of('code-review'),
          },
          new Date('2026-09-26T09:00:00Z'),
        ),
      ),
    ).toEqual([
      {
        kind: 'work.task-moved.v1',
        taskId: 'task_1',
        workspaceId: 'ws_1',
        from: 'implementation',
        to: 'code-review',
        at: '2026-09-26T09:00:00.000Z',
      },
    ]);
  });

  it('publishes a task finishing, also when its agent ends it before its last station', () => {
    const at = new Date('2026-10-02T09:15:00.000Z');

    expect(
      published(
        new TaskFinished(
          TaskId.of('task_1'),
          WorkspaceId.of('ws_1'),
          StationId.of('station_review'),
          at,
        ),
      ),
    ).toEqual([
      {
        kind: 'work.task-finished.v1',
        taskId: 'task_1',
        workspaceId: 'ws_1',
        stationId: 'station_review',
        at: at.toISOString(),
      },
    ]);
  });

  it('says how a dispatched run ended', () => {
    const ended = (event: DomainEvent) => published(event)[0]?.outcome;

    expect(ended(dispatchEnded('completed'))).toBe('completed');
    expect(ended(dispatchEnded('failed', 'exited'))).toBe('failed');
    expect(ended(dispatchEnded('exhausted', 'runner-lost'))).toBe('exhausted');
    expect(ended(dispatchEnded('cancelled'))).toBe('cancelled');
  });

  it('says which station a dispatched run worked at, which failure ended it, whether a person stopped it and whether it hands the work over', () => {
    expect(published(dispatchEnded('completed', null, true))).toEqual([
      {
        kind: 'work.dispatch-ended.v1',
        runId: 'run_1',
        workspaceId: 'ws_1',
        taskId: 'task_1',
        stationId: 'station_1',
        outcome: 'completed',
        failure: null,
        stopped: true,
        driver: 'line',
        handsOver: false,
      },
    ]);
    expect(published(dispatchEnded('completed'))[0]).toEqual(
      expect.objectContaining({ stopped: false, handsOver: true }),
    );
    expect(published(dispatchEnded('exhausted', 'runner-lost'))[0]).toEqual(
      expect.objectContaining({
        failure: 'runner-lost',
        stopped: false,
        handsOver: false,
      }),
    );
  });

  it('publishes who took a task over, where and from which run', () => {
    expect(
      published(
        new TaskHeld(
          TASK,
          WORKSPACE,
          TeamId.of('team_1'),
          HoldId.of('hold_1'),
          StationId.of('station_1'),
          UserId.of('user_1'),
          RUN,
          RECORDED_AT,
        ),
      ),
    ).toEqual([
      {
        kind: 'work.task-held.v1',
        taskId: 'task_1',
        workspaceId: 'ws_1',
        teamId: 'team_1',
        holdId: 'hold_1',
        stationId: 'station_1',
        by: 'user_1',
        fromRunId: 'run_1',
        at: RECORDED_AT.toISOString(),
      },
    ]);
  });

  it('publishes that nobody handed a task back when its hold ended by itself', () => {
    expect(
      published(
        new LineResumed(
          TASK,
          WORKSPACE,
          TeamId.of('team_1'),
          HoldId.of('hold_1'),
          StationId.of('station_1'),
          null,
          null,
          'exploring',
          'continue',
          [],
          [],
          [],
          RECORDED_AT,
          RECORDED_AT,
        ),
      ),
    ).toEqual([
      expect.objectContaining({ kind: 'work.line-resumed.v1', by: null }),
    ]);
  });

  it('publishes how a person handed a task back, with their turns and commits', () => {
    const head = (commit: string) =>
      CheckoutHead.of({ path: '/workspace/app', commit: commit.repeat(40) });

    expect(
      published(
        new LineResumed(
          TASK,
          WORKSPACE,
          TeamId.of('team_1'),
          HoldId.of('hold_1'),
          StationId.of('station_1'),
          UserId.of('user_1'),
          null,
          'exploring',
          'move-on',
          [RunId.of('run_turn')],
          [head('a')],
          [head('b')],
          RECORDED_AT,
          RECORDED_AT,
        ),
      ),
    ).toEqual([
      expect.objectContaining({
        kind: 'work.line-resumed.v1',
        fromRunId: null,
        end: 'move-on',
        turnRunIds: ['run_turn'],
        fromHeads: [{ path: '/workspace/app', commit: 'a'.repeat(40) }],
        toHeads: [{ path: '/workspace/app', commit: 'b'.repeat(40) }],
      }),
    ]);
  });

  it('publishes a run its task superseded', () => {
    expect(
      published(new DispatchSuperseded(RUN, WORKSPACE, TASK, RECORDED_AT)),
    ).toEqual([
      {
        kind: 'work.dispatch-superseded.v1',
        runId: 'run_1',
        workspaceId: 'ws_1',
        taskId: 'task_1',
        at: RECORDED_AT.toISOString(),
      },
    ]);
  });

  it('publishes what a person did to a task, who did it, after which run and in which note', () => {
    expect(
      published(
        new TaskActedOn(
          TASK,
          WORKSPACE,
          StationId.of('station_1'),
          'sent-back',
          UserId.of('user_1'),
          RUN,
          new Date('2026-09-26T09:00:00Z'),
          null,
          NotePosition.of(6),
        ),
      ),
    ).toEqual([
      {
        kind: 'work.task-acted-on.v1',
        taskId: 'task_1',
        workspaceId: 'ws_1',
        stationId: 'station_1',
        action: 'sent-back',
        by: 'user_1',
        afterRunId: 'run_1',
        at: '2026-09-26T09:00:00.000Z',
        tool: null,
        server: null,
        notePosition: 6,
      },
    ]);
  });

  it('publishes the tool a person dismissed, and its server', () => {
    expect(
      published(
        new TaskActedOn(
          TASK,
          WORKSPACE,
          StationId.of('station_1'),
          'dismissed',
          UserId.of('user_1'),
          RUN,
          new Date('2026-09-26T09:00:00Z'),
          CalledTool.of({ server: 'linear', tool: 'create_issue' }),
        ),
      ),
    ).toEqual([
      expect.objectContaining({
        action: 'dismissed',
        tool: 'create_issue',
        server: 'linear',
      }),
    ]);
  });

  it('publishes the memories a run was briefed with apart from those the cap omitted', () => {
    expect(
      published(
        new DispatchBriefed(
          RUN,
          WORKSPACE,
          TASK,
          BriefedMemories.of({
            briefed: [{ id: 'memory_1', key: 'memory-1' }],
            omitted: [{ id: 'memory_2', key: 'memory-2' }],
          }),
          'line',
        ),
      ),
    ).toEqual([
      {
        kind: 'work.dispatch-briefed.v1',
        runId: 'run_1',
        workspaceId: 'ws_1',
        taskId: 'task_1',
        memories: ['memory_1'],
        omitted: ['memory_2'],
        driver: 'line',
      },
    ]);
  });
});
