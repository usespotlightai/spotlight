import { instanceOf } from '@shared-kernel/domain/instance-of.fake-spec';
import { firstOf } from '@shared-kernel/domain/item-at';
import { Effort } from '@shared-kernel/domain/value-objects/effort.vo';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { HarnessModel } from '@shared-kernel/domain/value-objects/harness-model.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { LineKey } from '@shared-kernel/domain/value-objects/line-key.vo';
import { LineName } from '@shared-kernel/domain/value-objects/line-name.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import { RunnerImage } from '@shared-kernel/domain/value-objects/runner-image.vo';
import { RunnerPlacement } from '@shared-kernel/domain/value-objects/runner-placement.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { StationKey } from '@shared-kernel/domain/value-objects/station-key.vo';
import { StationName } from '@shared-kernel/domain/value-objects/station-name.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkingCopyStoreName } from '@shared-kernel/domain/value-objects/working-copy-names.vo';
import { WorkingCopyRequirement } from '@shared-kernel/domain/value-objects/working-copy-requirement.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { Chat } from '@work/domain/aggregates/chat.aggregate';
import { ChatHeardFromTask } from '@work/domain/events/chat-heard-from-task.event';
import { ChatMessageSent } from '@work/domain/events/chat-message-sent.event';
import { ChatMessagesAcknowledged } from '@work/domain/events/chat-messages-acknowledged.event';
import { ChatPullRequestOpened } from '@work/domain/events/chat-pull-request-opened.event';
import { ChatResolved } from '@work/domain/events/chat-resolved.event';
import { ChatRunAssigned } from '@work/domain/events/chat-run-assigned.event';
import { ChatRunEnded } from '@work/domain/events/chat-run-ended.event';
import { ChatRunNotStarted } from '@work/domain/events/chat-run-not-started.event';
import { ChatStarted } from '@work/domain/events/chat-started.event';
import { ProposalAcceptanceFailed } from '@work/domain/events/proposal-acceptance-failed.event';
import { ProposalAccepted } from '@work/domain/events/proposal-accepted.event';
import { ProposalBecameTask } from '@work/domain/events/proposal-became-task.event';
import { ProposalDismissed } from '@work/domain/events/proposal-dismissed.event';
import { ProposalRestored } from '@work/domain/events/proposal-restored.event';
import { ProposalsReplaced } from '@work/domain/events/proposals-replaced.event';
import { SetupPullRequestMerged } from '@work/domain/events/setup-pull-request-merged.event';
import { TaskProposed } from '@work/domain/events/task-proposed.event';
import { InvalidAttachmentError } from '@work/domain/exceptions/invalid-attachment.error';
import { InvalidChatMessageError } from '@work/domain/exceptions/invalid-chat-message.error';
import { InvalidChatTransitionError } from '@work/domain/exceptions/invalid-chat-transition.error';
import { InvalidTaskProposalError } from '@work/domain/exceptions/invalid-task-proposal.error';
import { MixedRunnerImagesError } from '@work/domain/exceptions/mixed-runner-images.error';
import { MixedWorkingCopyStoresError } from '@work/domain/exceptions/mixed-working-copy-stores.error';
import { NotASetupChatError } from '@work/domain/exceptions/not-a-setup-chat.error';
import { NotTheChatStarterError } from '@work/domain/exceptions/not-the-chat-starter.error';
import { UnknownStationError } from '@work/domain/exceptions/unknown-station.error';
import { UnknownTaskError } from '@work/domain/exceptions/unknown-task.error';
import { AttachmentId } from '@work/domain/value-objects/attachment-id.vo';
import { Attachment } from '@work/domain/value-objects/attachment.vo';
import { Branch } from '@work/domain/value-objects/branch.vo';
import { ChatMark } from '@work/domain/value-objects/chat-mark.vo';
import { ChatMessageBody } from '@work/domain/value-objects/chat-message-body.vo';
import { ChatPullRequest } from '@work/domain/value-objects/chat-pull-request.vo';
import { ConfigFolder } from '@work/domain/value-objects/config-folder.vo';
import { HarnessSession } from '@work/domain/value-objects/harness-session.vo';
import {
  lineMapOf,
  repositoryOf,
  stationOf,
} from '@work/domain/value-objects/line-map.fake-spec';
import { Mark } from '@work/domain/value-objects/mark.vo';
import { MessagePosition } from '@work/domain/value-objects/message-position.vo';
import { ProposalPlacement } from '@work/domain/value-objects/proposal-placement.vo';
import { ProposalPosition } from '@work/domain/value-objects/proposal-position.vo';
import { TargetStation } from '@work/domain/value-objects/target-station.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { TraceReference } from '@work/domain/value-objects/trace-reference.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-09-14T09:00:00.000Z');
const LATER = new Date('2026-09-14T09:05:00.000Z');
const MERGED_AT = new Date('2026-09-14T10:00:00.000Z');
const LATEST = new Date('2026-09-14T09:10:00.000Z');

const LEON = UserId.of('user_1');
const STRANGER = UserId.of('user_2');

const SECOND = MessagePosition.of(1);

const started = (body = 'Plan how retries back off.\nThen split it up.') =>
  Chat.start({
    lines: [],
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TeamId.of('team_1'),
    startedBy: LEON,
    harness: HarnessId.of('claude-code'),
    repositories: [Repository.of('acme/api'), Repository.of('acme/api')],
    body: ChatMessageBody.fromInput(body),
    now: NOW,
    newId: () => 'chat_1',
  });

const targetingStation = (stationTeam: TeamId) =>
  Chat.start({
    lines: [],
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TeamId.of('team_1'),
    startedBy: LEON,
    harness: HarnessId.of('claude-code'),
    body: ChatMessageBody.fromInput('Improve this station.'),
    targetStation: TargetStation.rehydrate({
      teamId: stationTeam,
      lineId: LineId.of('line_1'),
      lineKey: LineKey.of('delivery'),
      lineName: LineName.of('Delivery'),
      stationId: StationId.of('station_1'),
      stationKey: StationKey.of('implementation'),
      stationName: StationName.of('Implementation'),
    }),
    now: NOW,
    newId: () => 'chat_1',
  });

const working = () => {
  const chat = started().assignRun(RunId.of('run_1'), NOW);
  chat.pullEvents();
  return chat;
};

const proposing = () => {
  const chat = working().propose({
    runId: RunId.of('run_1'),
    placement: ProposalPlacement.of({
      lineId: LineId.of('line_1'),
      stationId: StationId.of('station_1'),
    }),
    title: TaskTitle.of('Back off exponentially'),
    description: null,
    base: null,
    at: LATER,
  });
  chat.pullEvents();
  return chat;
};

describe('Chat', () => {
  it('says it was deleted, naming the run it leaves behind', () => {
    const gone = started().assignRun(RunId.of('run_1'), NOW).deleted();
    const [event] = gone
      .pullEvents()
      .filter((each) => each.kind === 'chat.deleted');

    expect(gone.currentRunId).toBeNull();
    expect(event).toMatchObject({ runId: RunId.of('run_1') });
  });

  it('refuses repositories whose lines run in different images, wherever it is started from', () => {
    const lineIn = (key: string, repository: string, image: string) =>
      lineMapOf({
        id: LineId.of(`line_${key}`),
        workspaceId: WorkspaceId.of('ws_1'),
        teamId: TeamId.of('team_1'),
        key: LineKey.of(key),
        name: LineName.of(key),
        stations: [
          stationOf({
            id: StationId.of(`backlog_${key}`),
            key: StationKey.of('backlog'),
            name: StationName.of('Backlog'),
            position: 0,
            kind: 'backlog',
          }),
          stationOf({
            id: StationId.of(`completed_${key}`),
            key: StationKey.of('completed'),
            name: StationName.of('Completed'),
            position: 1,
            kind: 'completed',
          }),
        ],
        repositories: [
          repositoryOf(Repository.of(repository), {
            image: RunnerImage.of(image),
          }),
        ],
      });
    const starting = (repositories: readonly string[]) =>
      Chat.start({
        lines: [
          lineIn('web', 'acme/web', 'node:22'),
          lineIn('api', 'acme/api', 'python:3.13'),
        ],
        workspaceId: WorkspaceId.of('ws_1'),
        teamId: TeamId.of('team_1'),
        startedBy: LEON,
        harness: HarnessId.of('claude-code'),
        repositories: repositories.map((each) => Repository.of(each)),
        body: ChatMessageBody.fromInput('Why do retries fail?'),
        now: NOW,
        newId: () => 'chat_1',
      });

    expect(() => starting(['acme/web', 'acme/api'])).toThrow(
      MixedRunnerImagesError,
    );
    expect(starting(['acme/web']).repositories).toEqual([
      Repository.of('acme/web'),
    ]);
  });

  it('refuses repositories whose lines keep their working copies in different stores', () => {
    const lineIn = (key: string, repository: string, store: string | null) =>
      lineMapOf({
        id: LineId.of(`line_${key}`),
        workspaceId: WorkspaceId.of('ws_1'),
        teamId: TeamId.of('team_1'),
        key: LineKey.of(key),
        name: LineName.of(key),
        stations: [
          stationOf({
            id: StationId.of(`backlog_${key}`),
            key: StationKey.of('backlog'),
            name: StationName.of('Backlog'),
            position: 0,
            kind: 'backlog',
          }),
          stationOf({
            id: StationId.of(`completed_${key}`),
            key: StationKey.of('completed'),
            name: StationName.of('Completed'),
            position: 1,
            kind: 'completed',
          }),
        ],
        placement: RunnerPlacement.anywhere().keeping(
          WorkingCopyRequirement.keptIn(
            store === null ? null : WorkingCopyStoreName.of(store),
          ),
        ),
        repositories: [repositoryOf(Repository.of(repository))],
      });
    const starting = (repositories: readonly string[]) =>
      Chat.start({
        lines: [
          lineIn('web', 'acme/web', 'pando-eu'),
          lineIn('api', 'acme/api', null),
        ],
        workspaceId: WorkspaceId.of('ws_1'),
        teamId: TeamId.of('team_1'),
        startedBy: LEON,
        harness: HarnessId.of('claude-code'),
        repositories: repositories.map((each) => Repository.of(each)),
        body: ChatMessageBody.fromInput('Why do retries fail?'),
        now: NOW,
        newId: () => 'chat_1',
      });

    expect(() => starting(['acme/web', 'acme/api'])).toThrow(
      MixedWorkingCopyStoresError,
    );
    expect(starting(['acme/web']).repositories).toEqual([
      Repository.of('acme/web'),
    ]);
  });

  it('comes from a channel when it wears the marks it was started with', () => {
    const thread = Mark.of('slack.thread', 'C1:1700.1');
    const channel = Mark.of('slack.channel', 'C1');
    const chat = Chat.start({
      lines: [],
      workspaceId: WorkspaceId.of('ws_1'),
      teamId: TeamId.of('team_1'),
      startedBy: LEON,
      harness: HarnessId.of('claude-code'),
      body: ChatMessageBody.fromInput('Why do retries fail?'),
      marks: [ChatMark.finding(thread), ChatMark.ambient(channel)],
      now: NOW,
      newId: () => 'chat_1',
    });

    expect(chat.fromChannel).toBe(true);
    expect(started().fromChannel).toBe(false);
  });

  it('says when its run could not start, and wants following up', () => {
    const chat = working().runNotStarted(RunId.of('run_1'));

    expect(chat.running).toBe(false);
    expect(chat.wantsFollowUp).toBe(true);
    expect(chat.pullEvents().map((each) => each.kind)).toEqual([
      'chat.run-not-started',
    ]);
  });

  it('numbers its proposals for good, and lists only the open ones', () => {
    const chat = proposing().dismiss(SECOND, LEON, LATER);

    expect(chat.proposals.map((each) => each.number)).toEqual([1]);
    expect(chat.openProposals).toEqual([]);
  });

  it('keeps each mark once, as a finding mark when it is given both ways', () => {
    const thread = Mark.of('slack.thread', 'C1:1700.1');
    const channel = Mark.of('slack.channel', 'C1');
    const chat = Chat.start({
      lines: [],
      workspaceId: WorkspaceId.of('ws_1'),
      teamId: TeamId.of('team_1'),
      startedBy: LEON,
      harness: HarnessId.of('claude-code'),
      body: ChatMessageBody.fromInput('Why do retries fail?'),
      marks: [
        ChatMark.ambient(thread),
        ChatMark.ambient(channel),
        ChatMark.finding(thread),
        ChatMark.ambient(channel),
      ],
      now: NOW,
      newId: () => 'chat_1',
    });

    expect(chat.marks).toEqual([
      ChatMark.finding(thread),
      ChatMark.ambient(channel),
    ]);
  });

  it('lists only its open proposals', () => {
    const chat = proposing();

    expect(chat.openProposals.map((each) => each.proposal.title.value)).toEqual(
      ['Back off exponentially'],
    );
    expect(chat.dismiss(SECOND, LEON, LATER).openProposals).toHaveLength(0);
  });

  it('is named by the first line of what opened it, and says it started', () => {
    const chat = started();

    expect(chat.title.value).toBe('Plan how retries back off.');
    expect(chat.pullEvents()).toEqual([expect.any(ChatStarted)]);
  });

  it('keeps each repository once', () => {
    expect(started().repositories.map((each) => each.value)).toEqual([
      'acme/api',
    ]);
  });

  it('opens with the message of the person, waiting to be acknowledged', () => {
    const chat = started();

    expect(chat.messages).toHaveLength(1);
    expect(chat.unacknowledged.map((each) => each.position.value)).toEqual([0]);
  });

  it('hands its unacknowledged messages only to its current run', () => {
    const chat = started()
      .assignRun(RunId.of('run_1'), NOW)
      .addMessage({
        by: LEON,
        body: ChatMessageBody.of('And docs.'),
        at: LATER,
      });

    expect(
      chat.pendingFor(RunId.of('run_1')).map((each) => each.position.value),
    ).toEqual([1]);
    expect(chat.pendingFor(RunId.of('run_0'))).toEqual([]);
  });

  it('names an attachment where nothing was typed', () => {
    const chat = Chat.start({
      lines: [],
      workspaceId: WorkspaceId.of('ws_1'),
      teamId: TeamId.of('team_1'),
      startedBy: LEON,
      harness: HarnessId.of('claude-code'),
      body: ChatMessageBody.fromInput('', [
        Attachment.of({ id: 'file_1', name: 'queue.png', size: 10 }),
      ]),
      attachments: [
        Attachment.of({ id: 'file_1', name: 'queue.png', size: 10 }),
      ],
      now: NOW,
      newId: () => 'chat_1',
    });

    expect(chat.messages[0]?.body.value).toBe('Attached queue.png.');
  });

  it('keeps each shared trace once, and names them where nothing was typed', () => {
    const retries = TraceReference.of({
      taskId: TaskId.of('task_1'),
      title: TaskTitle.of('Retries back off'),
      teamId: TeamId.of('team_1'),
    });
    const traces = [retries, retries];

    const chat = Chat.start({
      lines: [],
      workspaceId: WorkspaceId.of('ws_1'),
      teamId: TeamId.of('team_1'),
      startedBy: LEON,
      harness: HarnessId.of('claude-code'),
      body: ChatMessageBody.fromInput('', [], [retries]),
      traces,
      now: NOW,
      newId: () => 'chat_1',
    });

    expect(chat.messages[0]?.body.value).toBe(
      'Shared the trace of Retries back off.',
    );
    expect(chat.messages[0]?.traces.map((each) => each.taskId.value)).toEqual([
      'task_1',
    ]);
  });

  it('shares no trace of another team, as if there were no such task', () => {
    const elsewhere = TraceReference.of({
      taskId: TaskId.of('task_9'),
      title: TaskTitle.of('Their retries'),
      teamId: TeamId.of('team_2'),
    });

    expect(() =>
      started().addMessage({
        by: LEON,
        body: ChatMessageBody.fromInput('And this?'),
        traces: [elsewhere],
        at: LATER,
      }),
    ).toThrow(UnknownTaskError);
  });

  it('keeps the station it was opened to improve', () => {
    const chat = targetingStation(TeamId.of('team_1'));

    expect(chat.targetStation?.stationKey.value).toBe('implementation');
    expect(chat.targetStation?.lineKey.value).toBe('delivery');
  });

  it('improves no station of another team, as if there were no such station', () => {
    expect(() => targetingStation(TeamId.of('team_2'))).toThrow(
      UnknownStationError,
    );
  });

  it('shares only so many traces at once', () => {
    const many = Array.from({ length: 21 }, (_, at) =>
      TraceReference.of({
        taskId: TaskId.of(`task_${at}`),
        title: TaskTitle.of('Retries'),
        teamId: TeamId.of('team_1'),
      }),
    );

    expect(() =>
      started().addMessage({
        by: LEON,
        body: ChatMessageBody.fromInput('All of these'),
        traces: many,
        at: LATER,
      }),
    ).toThrow(InvalidChatMessageError);
  });

  it('does not open with nothing at all', () => {
    expect(() => started('   ')).toThrow(InvalidChatMessageError);
  });

  it('accepts messages only from the person who started it', () => {
    expect(() =>
      working().addMessage({
        by: STRANGER,
        body: ChatMessageBody.of('Me too.'),
        at: LATER,
      }),
    ).toThrow(NotTheChatStarterError);
  });

  it('has the messages acknowledged once a run works it', () => {
    const chat = working();

    expect(chat.running).toBe(true);
    expect(chat.unacknowledged).toHaveLength(0);
  });

  it('says which of its messages a run acknowledged', () => {
    const assigned = working()
      .runEnded(RunId.of('run_1'), {
        session: HarnessSession.of('session_1'),
        claimedBy: null,
        lastWordsAt: null,
        endedAt: LATER,
      })
      .chat.addMessage({
        by: LEON,
        body: ChatMessageBody.of('And then?'),
        at: LATER,
      })
      .assignRun(RunId.of('run_2'), LATER);

    const event = assigned
      .pullEvents()
      .find((each) => each instanceof ChatRunAssigned);

    expect(event).toBeInstanceOf(ChatRunAssigned);
    expect(
      instanceOf(ChatRunAssigned, event).acknowledged.map((each) => each.value),
    ).toEqual([1]);
    expect(
      assigned
        .messagesAt(instanceOf(ChatRunAssigned, event).acknowledged)
        .map((each) => each.body.value),
    ).toEqual(['And then?']);
  });

  it('unacknowledges only what a run that ended without a session acknowledged, and wants following up', () => {
    const assigned = working()
      .runEnded(RunId.of('run_1'), {
        session: HarnessSession.of('session_1'),
        claimedBy: null,
        lastWordsAt: null,
        endedAt: LATER,
      })
      .chat.addMessage({
        by: LEON,
        body: ChatMessageBody.of('Split it.'),
        at: LATER,
      })
      .assignRun(RunId.of('run_2'), LATER)
      .addMessage({
        by: LEON,
        body: ChatMessageBody.of('And docs.'),
        at: LATER,
      });

    const released = assigned.runEndedWithoutSession(RunId.of('run_2'));

    expect(released.running).toBe(false);
    expect(released.unacknowledged.map((each) => each.position.value)).toEqual([
      1, 2,
    ]);
    expect(released.messages[0]?.wasAcknowledgedBy(RunId.of('run_1'))).toBe(
      true,
    );
    expect(released.wantsFollowUp).toBe(true);
  });

  it('records the failure of its current run after the messages so far', () => {
    const failed = working().runFailed(
      RunId.of('run_1'),
      ChatMessageBody.of('Exit code: 1'),
      LATER,
    );

    expect(
      failed.messages.map((each) => [
        each.position.value,
        each.kind,
        each.runId?.value ?? null,
      ]),
    ).toEqual([
      [0, 'message', null],
      [1, 'failed', 'run_1'],
    ]);
    expect(failed.messages[1]?.body.value).toBe('Exit code: 1');
    expect(failed.unacknowledged).toHaveLength(0);
  });

  it('records no failure of a run it has moved past', () => {
    const unchanged = working().runFailed(
      RunId.of('run_2'),
      ChatMessageBody.of('Exit code: 1'),
      LATER,
    );

    expect(unchanged.messages).toHaveLength(1);
  });

  it('keeps what a run acknowledged when a run that is not its current run sameModel nothing', () => {
    const unchanged = working().runEndedWithoutSession(RunId.of('run_2'));

    expect(unchanged.running).toBe(true);
    expect(unchanged.unacknowledged).toHaveLength(0);
  });

  it('counts nothing as acknowledged by a run that is not its current run', () => {
    const withMessage = working()
      .runEnded(RunId.of('run_1'), {
        session: HarnessSession.of('session_1'),
        claimedBy: null,
        lastWordsAt: null,
        endedAt: LATER,
      })
      .chat.addMessage({
        by: LEON,
        body: ChatMessageBody.of('Split it.'),
        at: LATER,
      });

    expect(
      withMessage.acknowledgeUpTo(RunId.of('run_1'), SECOND, LATER)
        .unacknowledged,
    ).toHaveLength(1);
  });

  it('keeps what a run acknowledged once it started', () => {
    const acknowledged = working()
      .addMessage({
        by: LEON,
        body: ChatMessageBody.of('Split it.'),
        at: LATER,
      })
      .acknowledgeUpTo(RunId.of('run_1'), SECOND, LATER);

    expect(acknowledged.messages[1]?.wasAcknowledgedBy(RunId.of('run_1'))).toBe(
      true,
    );
    expect(
      acknowledged.runEnded(RunId.of('run_1'), {
        session: HarnessSession.of('session_1'),
        claimedBy: null,
        lastWordsAt: null,
        endedAt: LATER,
      }).chat.wantsFollowUp,
    ).toBe(false);
  });

  it('is not assigned to a second run while one works it', () => {
    expect(() => working().assignRun(RunId.of('run_2'), LATER)).toThrow(
      InvalidChatTransitionError,
    );
  });

  it('keeps a message sent while it is worked unacknowledged, until a run acknowledges it', () => {
    const withMessage = working().addMessage({
      by: LEON,
      body: ChatMessageBody.of('Split it.'),
      at: LATER,
    });

    expect(
      withMessage.unacknowledged.map((each) => each.position.value),
    ).toEqual([1]);
    expect(
      withMessage.acknowledgeUpTo(RunId.of('run_1'), SECOND, LATER)
        .unacknowledged,
    ).toHaveLength(0);
  });

  it('answers with the model and effort the person picks, keeping the harness, and keeps them when nothing is picked', () => {
    const picked = started().addMessage({
      by: LEON,
      body: ChatMessageBody.of('Think harder.'),
      model: HarnessModel.of('opus'),
      effort: Effort.of('high'),
      at: LATER,
    });

    expect(picked.model?.value).toBe('opus');
    expect(picked.effort?.value).toBe('high');
    expect(picked.harness.value).toBe(started().harness.value);

    const sameModel = picked.addMessage({
      by: LEON,
      body: ChatMessageBody.of('And again.'),
      at: LATER,
    });
    expect(sameModel.model?.value).toBe('opus');

    const defaulted = sameModel.addMessage({
      by: LEON,
      body: ChatMessageBody.of('Back to the default.'),
      model: null,
      effort: null,
      at: LATER,
    });
    expect(defaulted.model).toBeNull();
    expect(defaulted.effort).toBeNull();
  });

  it('wants following up only once its run is done and a message is left unacknowledged', () => {
    const withMessage = working().addMessage({
      by: LEON,
      body: ChatMessageBody.of('Split it.'),
      at: LATER,
    });

    expect(withMessage.wantsFollowUp).toBe(false);
    expect(
      withMessage.runEnded(RunId.of('run_1'), {
        session: HarnessSession.of('session_1'),
        claimedBy: null,
        lastWordsAt: null,
        endedAt: LATER,
      }).chat.wantsFollowUp,
    ).toBe(true);
    expect(
      working().runEnded(RunId.of('run_1'), {
        session: HarnessSession.of('session_1'),
        claimedBy: null,
        lastWordsAt: null,
        endedAt: LATER,
      }).chat.wantsFollowUp,
    ).toBe(false);
  });

  describe('when its run ends', () => {
    const SESSION = HarnessSession.of('session_1');
    const RUNNER = RunnerId.of('runner_1');
    const messagedMeanwhile = () =>
      working().addMessage({
        by: LEON,
        body: ChatMessageBody.of('Split it.'),
        at: LATER,
      });

    it('keeps the session the run worked in and follows up on the messages sent meanwhile', () => {
      const ended = messagedMeanwhile().runEnded(RunId.of('run_1'), {
        session: SESSION,
        claimedBy: RUNNER,
        lastWordsAt: null,
        endedAt: LATER,
      });

      expect(ended.chat.running).toBe(false);
      expect(ended.chat.session?.equals(SESSION)).toBe(true);
      expect(ended.followsUp).toBe(true);
    });

    it('does not follow up when every message was taken', () => {
      const ended = working().runEnded(RunId.of('run_1'), {
        session: SESSION,
        claimedBy: RUNNER,
        lastWordsAt: null,
        endedAt: LATER,
      });

      expect(ended.chat.running).toBe(false);
      expect(ended.followsUp).toBe(false);
    });

    it('unacknowledges what a run that ended without a session acknowledged, and leaves the follow-up for later', () => {
      const ended = messagedMeanwhile().runEnded(RunId.of('run_1'), {
        session: null,
        claimedBy: RUNNER,
        lastWordsAt: null,
        endedAt: LATER,
      });

      expect(ended.chat.running).toBe(false);
      expect(
        ended.chat.unacknowledged.map((each) => each.position.value),
      ).toEqual([0, 1]);
      expect(ended.followsUp).toBe(false);
    });

    it('stays as it is when a run that is not its current run ends', () => {
      const chat = working();
      const ended = chat.runEnded(RunId.of('run_2'), {
        session: SESSION,
        claimedBy: RUNNER,
        lastWordsAt: null,
        endedAt: LATER,
      });

      expect(ended.chat).toBe(chat);
      expect(ended.followsUp).toBe(false);
    });
  });

  it('ends its run only for the run that works it', () => {
    const chat = working();

    expect(
      chat.runEnded(RunId.of('run_2'), {
        session: HarnessSession.of('session_1'),
        claimedBy: null,
        lastWordsAt: null,
        endedAt: LATER,
      }).chat.running,
    ).toBe(true);
    expect(
      chat.runEnded(RunId.of('run_1'), {
        session: HarnessSession.of('session_1'),
        claimedBy: null,
        lastWordsAt: null,
        endedAt: LATER,
      }).chat.running,
    ).toBe(false);
  });

  it('may be stopped only by the person who started it, and only while worked', () => {
    expect(working().stoppableBy(LEON).value).toBe('run_1');
    expect(() => working().stoppableBy(STRANGER)).toThrow(
      NotTheChatStarterError,
    );
    expect(() => started().stoppableBy(LEON)).toThrow(
      InvalidChatTransitionError,
    );
  });

  it('carries on taking up the session it was worked in', () => {
    const plain = started().resume();
    const resume = working()
      .runEnded(RunId.of('run_1'), {
        session: HarnessSession.of('session_1'),
        claimedBy: RunnerId.of('runner_1'),
        lastWordsAt: null,
        endedAt: LATER,
      })
      .chat.resume();

    expect(plain.session).toBeNull();
    expect(resume.session?.value).toBe('session_1');
  });

  it('takes a proposal only from the run working it', () => {
    expect(() =>
      started().propose({
        runId: RunId.of('run_1'),
        placement: ProposalPlacement.of({
          lineId: LineId.of('line_1'),
          stationId: StationId.of('station_1'),
        }),
        title: TaskTitle.of('Back off exponentially'),
        description: null,
        base: null,
        at: LATER,
      }),
    ).toThrow(InvalidChatTransitionError);
  });

  it('keeps a proposal open, says it was proposed, and never hands it back to a run', () => {
    const chat = working().propose({
      runId: RunId.of('run_1'),
      placement: ProposalPlacement.of({
        lineId: LineId.of('line_1'),
        stationId: StationId.of('station_1'),
      }),
      title: TaskTitle.of('Back off exponentially'),
      description: null,
      base: null,
      at: LATER,
    });

    expect(chat.proposalAt(SECOND).isOpen).toBe(true);
    expect(chat.messages[1]?.kind).toBe('proposed');
    expect(chat.unacknowledged).toHaveLength(0);
  });

  it('accepts a proposal for the person who started it, saying what to create', () => {
    const accepted = proposing().accept(SECOND, LEON, LATER);
    const [event] = accepted.pullEvents();

    expect(accepted.proposalAt(SECOND).state).toBe('accepted');
    expect(event).toBeInstanceOf(ProposalAccepted);
    expect(instanceOf(ProposalAccepted, event).title.value).toBe(
      'Back off exponentially',
    );
    expect(instanceOf(ProposalAccepted, event).acceptedBy.equals(LEON)).toBe(
      true,
    );
  });

  it('sends the files on a proposal along when it is accepted', () => {
    const mockup = Attachment.of({
      id: 'att_copy',
      name: 'mockup.png',
      contentType: 'image/png',
      size: 1024,
    });
    const chat = working().propose({
      runId: RunId.of('run_1'),
      placement: ProposalPlacement.of({
        lineId: LineId.of('line_1'),
        stationId: StationId.of('station_1'),
      }),
      title: TaskTitle.of('Match the mockup'),
      description: null,
      base: null,
      attachments: [mockup],
      at: LATER,
    });
    chat.pullEvents();

    const [event] = chat.accept(SECOND, LEON, LATER).pullEvents();

    expect(instanceOf(ProposalAccepted, event).attachments).toEqual([mockup]);
    expect(chat.allAttachments).toEqual([mockup]);
    expect(chat.sharedAttachments).toEqual([]);
    expect(() => chat.attachmentsOf([AttachmentId.of('att_copy')])).toThrow(
      InvalidAttachmentError,
    );
  });

  it('carries the base branch a proposal names to the task it accepts', () => {
    const chat = working().propose({
      runId: RunId.of('run_1'),
      placement: ProposalPlacement.of({
        lineId: LineId.of('line_1'),
        stationId: StationId.of('station_1'),
      }),
      title: TaskTitle.of('Fix the release'),
      description: null,
      base: Branch.of('release/1.x'),
      at: LATER,
    });
    chat.pullEvents();

    const [event] = chat.accept(SECOND, LEON, LATER).pullEvents();

    expect(instanceOf(ProposalAccepted, event).base?.value).toBe('release/1.x');
    expect(chat.proposalAt(SECOND).base?.value).toBe('release/1.x');
  });

  it('finds only files attached to the chat', () => {
    const mockup = Attachment.of({
      id: 'att_mockup',
      name: 'mockup.png',
      contentType: 'image/png',
      size: 1024,
    });
    const chat = Chat.start({
      lines: [],
      workspaceId: WorkspaceId.of('ws_1'),
      teamId: TeamId.of('team_1'),
      startedBy: LEON,
      harness: HarnessId.of('claude-code'),
      body: ChatMessageBody.of('Match this.'),
      attachments: [mockup],
      now: NOW,
      newId: () => 'chat_1',
    });

    expect(
      chat.attachmentsOf([
        AttachmentId.of('att_mockup'),
        AttachmentId.of('att_mockup'),
      ]),
    ).toEqual([mockup]);
    expect(() => chat.attachmentsOf([AttachmentId.of('att_other')])).toThrow(
      InvalidAttachmentError,
    );
  });

  it('lets nobody else accept or dismiss a proposal', () => {
    expect(() => proposing().accept(SECOND, STRANGER, LATER)).toThrow(
      NotTheChatStarterError,
    );
    expect(() => proposing().dismiss(SECOND, STRANGER, LATER)).toThrow(
      NotTheChatStarterError,
    );
  });

  it('remembers the task an accepted proposal became', () => {
    const created = proposing()
      .accept(SECOND, LEON, LATER)
      .proposalBecame(SECOND, TaskId.of('task_1'), LATER);

    expect(created.proposalAt(SECOND).state).toBe('created');
    expect(created.proposalAt(SECOND).taskId?.value).toBe('task_1');
  });

  it('opens a proposal again where its task could not be created', () => {
    const reopened = proposing()
      .accept(SECOND, LEON, LATER)
      .recordAcceptanceFailure(SECOND, LATER);

    expect(reopened.proposalAt(SECOND).isOpen).toBe(true);
    expect(reopened.recordAcceptanceFailure(SECOND, LATER)).toBe(reopened);
  });

  it('dismisses a proposal once, saying so', () => {
    const dismissed = proposing().dismiss(SECOND, LEON, LATER);

    expect(dismissed.proposalAt(SECOND).state).toBe('dismissed');
    expect(dismissed.pullEvents()).toEqual([expect.any(ProposalDismissed)]);
    expect(() => dismissed.accept(SECOND, LEON, LATER)).toThrow(
      InvalidTaskProposalError,
    );
  });

  it('opens a dismissed proposal again for the person who started the chat', () => {
    const restored = proposing()
      .dismiss(SECOND, LEON, LATER)
      .resolve(LEON, LATER)
      .restoreProposal(SECOND, LEON, LATEST);

    expect(restored.proposalAt(SECOND).isOpen).toBe(true);
    expect(restored.proposalAt(SECOND).decidedAt).toBeNull();
    expect(restored.resolvedAt).toBeNull();
    expect(restored.reopenedAt).toEqual(LATEST);
    expect(restored.pullEvents()).toContainEqual(expect.any(ProposalRestored));
    expect(() =>
      proposing()
        .dismiss(SECOND, LEON, LATER)
        .restoreProposal(SECOND, STRANGER, LATER),
    ).toThrow(NotTheChatStarterError);
  });

  it('opens again only a dismissed or replaced proposal', () => {
    expect(() => proposing().restoreProposal(SECOND, LEON, LATER)).toThrow(
      InvalidTaskProposalError,
    );
  });

  it('replaces the open proposals a newer proposal names, by number', () => {
    const third = MessagePosition.of(2);
    const replacing = proposing().propose({
      runId: RunId.of('run_1'),
      placement: ProposalPlacement.of({
        lineId: LineId.of('line_1'),
        stationId: StationId.of('station_1'),
      }),
      title: TaskTitle.of('Back off with jitter'),
      description: null,
      base: null,
      replaces: [1],
      at: LATER,
    });

    expect(replacing.proposalAt(SECOND).state).toBe('replaced');
    expect(replacing.proposalAt(SECOND).replacedBy?.value).toBe(third.value);
    expect(replacing.proposalAt(third).isOpen).toBe(true);
    expect(replacing.pullEvents()).toEqual([
      new ProposalsReplaced(
        replacing.id,
        replacing.workspaceId,
        LEON,
        [SECOND],
        third,
      ),
      expect.anything(),
    ]);
    expect(
      replacing.restoreProposal(SECOND, LEON, LATER).proposalAt(SECOND).isOpen,
    ).toBe(true);
  });

  it('leaves a decided proposal as it is when a newer one names it', () => {
    const replacing = proposing()
      .dismiss(SECOND, LEON, LATER)
      .propose({
        runId: RunId.of('run_1'),
        placement: ProposalPlacement.of({
          lineId: LineId.of('line_1'),
          stationId: StationId.of('station_1'),
        }),
        title: TaskTitle.of('Back off with jitter'),
        description: null,
        base: null,
        replaces: [1],
        at: LATER,
      });

    expect(replacing.proposalAt(SECOND).state).toBe('dismissed');
    expect(replacing.pullEvents()).not.toContainEqual(
      expect.any(ProposalsReplaced),
    );
  });

  it('refuses to replace a proposal it does not have', () => {
    expect(() =>
      proposing().propose({
        runId: RunId.of('run_1'),
        placement: ProposalPlacement.of({
          lineId: LineId.of('line_1'),
          stationId: StationId.of('station_1'),
        }),
        title: TaskTitle.of('Back off with jitter'),
        description: null,
        base: null,
        replaces: [4],
        at: LATER,
      }),
    ).toThrow(InvalidTaskProposalError);
  });

  describe('a plan of tasks that wait for each other', () => {
    const THIRD = MessagePosition.of(2);
    const waiting = (chat: Chat, blockedBy: readonly number[]) =>
      chat.propose({
        runId: RunId.of('run_1'),
        placement: ProposalPlacement.of({
          lineId: LineId.of('line_1'),
          stationId: StationId.of('station_1'),
        }),
        title: TaskTitle.of('Back off with jitter'),
        description: null,
        base: null,
        blockedBy,
        at: LATER,
      });

    it('names, by number, the earlier proposals a proposal waits for', () => {
      expect(waiting(proposing(), [1]).proposalAt(THIRD).blockedBy).toEqual([
        ProposalPosition.of(SECOND.value),
      ]);
      expect(() => waiting(proposing(), [2])).toThrow(InvalidTaskProposalError);
    });

    it('creates a waiting task only once the task it waits for exists, and blocks it by that task', () => {
      const planned = waiting(proposing(), [1]);

      expect(() => planned.accept(THIRD, LEON, LATER)).toThrow(
        'This proposal waits for proposal 1. Create that task first.',
      );

      const first = planned
        .accept(SECOND, LEON, LATER)
        .proposalBecame(SECOND, TaskId.of('task_1'), LATER);
      first.pullEvents();

      const accepted = first
        .accept(THIRD, LEON, LATER)
        .pullEvents()
        .find((each) => each instanceof ProposalAccepted);

      expect(accepted?.blockedBy).toEqual([TaskId.of('task_1')]);
    });

    it('also waits for the existing tasks it names, once created', () => {
      const planned = proposing().propose({
        runId: RunId.of('run_1'),
        placement: ProposalPlacement.of({
          lineId: LineId.of('line_1'),
          stationId: StationId.of('station_1'),
        }),
        title: TaskTitle.of('Back off with jitter'),
        description: null,
        base: null,
        blockedBy: [1],
        blockedByTasks: [TaskId.of('task_api'), TaskId.of('task_api')],
        at: LATER,
      });
      const first = planned
        .accept(SECOND, LEON, LATER)
        .proposalBecame(SECOND, TaskId.of('task_1'), LATER);
      first.pullEvents();

      const accepted = first
        .accept(THIRD, LEON, LATER)
        .pullEvents()
        .find((each) => each instanceof ProposalAccepted);

      expect(planned.proposalAt(THIRD).blockedByTasks).toEqual([
        TaskId.of('task_api'),
      ]);
      expect(accepted?.blockedBy).toEqual([
        TaskId.of('task_1'),
        TaskId.of('task_api'),
      ]);
    });

    it('cannot wait for a proposal the person dismissed, nor for one it replaces', () => {
      expect(() =>
        waiting(proposing().dismiss(SECOND, LEON, LATER), [1]),
      ).toThrow('Proposal 1 is dismissed. A proposal cannot wait for it.');
      expect(() =>
        proposing().propose({
          runId: RunId.of('run_1'),
          placement: ProposalPlacement.of({
            lineId: LineId.of('line_1'),
            stationId: StationId.of('station_1'),
          }),
          title: TaskTitle.of('Back off with jitter'),
          description: null,
          base: null,
          replaces: [1],
          blockedBy: [1],
          at: LATER,
        }),
      ).toThrow('Proposal 1 is replaced. A proposal cannot wait for it.');
    });

    it('stops waiting for a proposal the person dismisses later', () => {
      const accepted = waiting(proposing(), [1])
        .dismiss(SECOND, LEON, LATER)
        .accept(THIRD, LEON, LATER)
        .pullEvents()
        .find((each) => each instanceof ProposalAccepted);

      expect(accepted?.blockedBy).toEqual([]);
    });
  });

  it('never creates a task from a proposal nobody accepted', () => {
    expect(() =>
      proposing().proposalBecame(SECOND, TaskId.of('task_1'), LATER),
    ).toThrow(InvalidTaskProposalError);
  });

  it('has no proposal where there is only a message', () => {
    expect(() => proposing().proposalAt(MessagePosition.of(0))).toThrow(
      InvalidChatTransitionError,
    );
  });

  describe('in the inbox', () => {
    const SESSION = HarnessSession.of('session_1');
    const ended = (chat: Chat, lastWordsAt: Date | null = null) =>
      chat.runEnded(RunId.of('run_1'), {
        session: SESSION,
        claimedBy: null,
        lastWordsAt,
        endedAt: LATER,
      }).chat;
    const accepted = (chat: Chat) =>
      chat
        .accept(SECOND, LEON, LATER)
        .proposalBecame(SECOND, TaskId.of('task_1'), LATER);

    it('saves a read marker only when a proposal is newer than the last one', () => {
      const read = proposing().markRead(LEON, LATER);

      expect(read.readAt).toEqual(LATER);
      expect(read.markRead(LEON, new Date('2026-09-15T10:00:00.000Z'))).toBe(
        read,
      );
    });

    it('moves the read marker forward for a proposal made after it', () => {
      const read = working().markRead(LEON, NOW);
      const proposed = read.propose({
        runId: RunId.of('run_1'),
        placement: ProposalPlacement.of({
          lineId: LineId.of('line_1'),
          stationId: StationId.of('station_1'),
        }),
        title: TaskTitle.of('Back off exponentially'),
        description: null,
        base: null,
        at: LATER,
      });

      expect(proposed.markRead(LEON, LATER).readAt).toEqual(LATER);
    });

    it('stays read when only the person writes after the read marker, as the inbox counts it', () => {
      const read = proposing().markRead(LEON, LATER);
      const written = read.addMessage({
        by: LEON,
        body: ChatMessageBody.of('And add jitter.'),
        at: new Date('2026-09-15T12:00:00.000Z'),
      });

      expect(written.unread).toBe(false);
      expect(written.markRead(LEON, new Date('2026-09-15T13:00:00.000Z'))).toBe(
        written,
      );
    });

    it('resolves once the person reads an answer that leaves nothing to decide, and keeps its working copy for a follow-up', () => {
      const answered = ended(working());
      answered.pullEvents();

      const read = answered.markRead(LEON, LATEST);

      expect(read.resolvedAt).toEqual(LATEST);
      expect(read.readAt).toEqual(LATEST);
      expect(read.pullEvents()).toEqual([]);
    });

    it('takes a follow-up on a chat resolved on read without resolving or reopening it again', () => {
      const answered = ended(working());
      answered.pullEvents();
      const read = answered.markRead(LEON, LATEST);
      const followedUp = read.addMessage({
        by: LEON,
        body: ChatMessageBody.of('And what about jitter?'),
        at: new Date('2026-09-15T12:00:00.000Z'),
      });

      expect(followedUp.resolvedAt).toBeNull();
      expect(followedUp.keepsNoLiveWorkingCopy).toBe(false);
      expect(followedUp.pullEvents().map((event) => event.constructor)).toEqual(
        [ChatMessageSent],
      );
    });

    it('keeps waiting for the person on read while a proposal is open', () => {
      const read = ended(proposing()).markRead(LEON, LATEST);

      expect(read.resolvedAt).toBeNull();
      expect(read.readAt).toEqual(LATEST);
    });

    it('keeps waiting on read while the agent has not answered yet', () => {
      expect(working().markRead(LEON, LATEST).resolvedAt).toBeNull();
      expect(started().markRead(LEON, LATEST).resolvedAt).toBeNull();
      expect(
        ended(working())
          .addMessage({
            by: LEON,
            body: ChatMessageBody.of('And what about jitter?'),
            at: LATER,
          })
          .markRead(LEON, LATEST).resolvedAt,
      ).toBeNull();
    });

    it('stays open on read when the person reopened it after the answer', () => {
      const reopened = ended(working())
        .resolve(LEON, LATER)
        .reopen(LEON, LATEST);
      const readAt = new Date('2026-09-14T09:15:00.000Z');

      expect(reopened.markRead(LEON, readAt).resolvedAt).toBeNull();
    });

    it('resolves on read again once the agent answers a message sent after a reopen', () => {
      const answeredAgain = ended(working())
        .resolve(LEON, LATER)
        .reopen(LEON, LATEST)
        .addMessage({
          by: LEON,
          body: ChatMessageBody.of('And what about jitter?'),
          at: LATEST,
        })
        .assignRun(RunId.of('run_2'), new Date('2026-09-14T09:12:00.000Z'))
        .runEnded(RunId.of('run_2'), {
          session: SESSION,
          claimedBy: null,
          lastWordsAt: null,
          endedAt: new Date('2026-09-14T09:14:00.000Z'),
        }).chat;
      const readAt = new Date('2026-09-14T09:15:00.000Z');

      expect(answeredAgain.markRead(LEON, readAt).resolvedAt).toEqual(readAt);
    });

    it('keeps waiting on read while a proposal waits for its task', () => {
      const read = ended(proposing().accept(SECOND, LEON, LATER)).markRead(
        LEON,
        LATEST,
      );

      expect(read.resolvedAt).toBeNull();
    });

    it('resolves and reopens by hand, only for the person who started it', () => {
      const resolved = started().resolve(LEON, LATER);

      expect(resolved.resolvedAt).toEqual(LATER);
      expect(resolved.readAt).toEqual(LATER);
      expect(resolved.resolve(LEON, new Date('2026-09-15T09:00:00.000Z'))).toBe(
        resolved,
      );
      const reopenAt = new Date('2026-09-15T14:00:00.000Z');

      expect(resolved.reopen(LEON, reopenAt).resolvedAt).toBeNull();
      expect(resolved.reopen(LEON, reopenAt).reopenedAt).toEqual(reopenAt);
      expect(started().reopen(LEON, reopenAt).reopenedAt).toBeNull();
      expect(() => started().resolve(STRANGER, LATER)).toThrow(
        NotTheChatStarterError,
      );
      expect(() => resolved.reopen(STRANGER, LATER)).toThrow(
        NotTheChatStarterError,
      );
      expect(() => started().markRead(STRANGER, LATER)).toThrow(
        NotTheChatStarterError,
      );
    });

    it('resolves itself when the last open proposal became a task', () => {
      const created = accepted(proposing());

      expect(created.resolvedAt).toEqual(LATER);
      expect(created.readAt).toEqual(LATER);
    });

    it('says it was resolved, once, and keeps no live working copy while no run is in progress', () => {
      const resolved = started().resolve(LEON, LATER);
      const events = resolved.pullEvents();

      expect(events).toContainEqual(
        new ChatResolved(resolved.id, resolved.workspaceId, LEON, LATER),
      );
      expect(
        resolved
          .resolve(LEON, LATEST)
          .pullEvents()
          .filter((each) => each.kind === 'chat.resolved'),
      ).toEqual([]);
      expect(resolved.keepsNoLiveWorkingCopy).toBe(true);
      expect(started().keepsNoLiveWorkingCopy).toBe(false);
      expect(working().resolve(LEON, NOW).keepsNoLiveWorkingCopy).toBe(false);
      expect(ended(working().resolve(LEON, NOW)).keepsNoLiveWorkingCopy).toBe(
        false,
      );
    });

    it('says it was resolved when the last open proposal became a task', () => {
      const created = accepted(proposing());

      expect(created.pullEvents()).toContainEqual(
        new ChatResolved(created.id, created.workspaceId, LEON, LATER),
      );
      expect(created.running).toBe(true);
      expect(ended(created).keepsNoLiveWorkingCopy).toBe(true);
    });

    it('stays open while another proposal waits', () => {
      const twice = proposing().propose({
        runId: RunId.of('run_1'),
        placement: ProposalPlacement.of({
          lineId: LineId.of('line_1'),
          stationId: StationId.of('station_1'),
        }),
        title: TaskTitle.of('Cap the delay'),
        description: null,
        base: null,
        at: LATER,
      });

      expect(accepted(twice).resolvedAt).toBeNull();
    });

    it('stays unresolved when a proposal is dismissed', () => {
      expect(proposing().dismiss(SECOND, LEON, LATER).resolvedAt).toBeNull();
    });

    it('does not resolve while a proposal is accepted but its task is not made', () => {
      expect(proposing().accept(SECOND, LEON, LATER).resolvedAt).toBeNull();
    });

    it('opens again when the agent proposes after it was resolved', () => {
      expect(
        working()
          .resolve(LEON, NOW)
          .propose({
            runId: RunId.of('run_1'),
            placement: ProposalPlacement.of({
              lineId: LineId.of('line_1'),
              stationId: StationId.of('station_1'),
            }),
            title: TaskTitle.of('Back off exponentially'),
            description: null,
            base: null,
            at: LATER,
          }).resolvedAt,
      ).toBeNull();
    });

    it('opens again as of the run end when a run ends after it was resolved', () => {
      const reopened = ended(working().resolve(LEON, NOW));

      expect(reopened.resolvedAt).toBeNull();
      expect(reopened.reopenedAt).toEqual(LATER);
    });

    it('keeps no reopening time when its run ends while it was open', () => {
      expect(ended(working()).reopenedAt).toBeNull();
    });

    const THIRD = MessagePosition.of(2);
    const proposingTwice = () =>
      proposing().propose({
        runId: RunId.of('run_1'),
        placement: ProposalPlacement.of({
          lineId: LineId.of('line_1'),
          stationId: StationId.of('station_1'),
        }),
        title: TaskTitle.of('Cap the delay'),
        description: null,
        base: null,
        at: LATER,
      });

    it('stays resolved when its run ends with nothing waiting after its proposed task was created', () => {
      const chat = ended(accepted(proposing()));

      expect(chat.resolvedAt).toEqual(LATER);
      expect(chat.pullEvents()).toContainEqual(
        new ChatRunEnded(
          chat.id,
          chat.workspaceId,
          LEON,
          RunId.of('run_1'),
          true,
        ),
      );
    });

    it('stays resolved when the agent last wrote before the person resolved it', () => {
      expect(ended(accepted(proposing()), NOW).resolvedAt).toEqual(LATER);
      expect(ended(accepted(proposing()), LATER).resolvedAt).toEqual(LATER);
    });

    it('opens again when its run ends with words the agent wrote after it was resolved', () => {
      const wroteAfter = new Date('2026-09-15T09:06:00.000Z');

      const reopened = ended(accepted(proposing()), wroteAfter);

      expect(reopened.resolvedAt).toBeNull();
      expect(reopened.reopenedAt).toEqual(LATER);
    });

    it('stays resolved when its run ends after one proposal was dismissed and the other became a task', () => {
      const chat = accepted(proposingTwice().dismiss(THIRD, LEON, LATER));

      expect(chat.resolvedAt).toEqual(LATER);
      expect(ended(chat).resolvedAt).toEqual(LATER);
    });

    it('resolves when the last open proposal is dismissed after another became a task, and stays resolved when the run ends', () => {
      const created = accepted(proposingTwice());

      expect(created.resolvedAt).toBeNull();
      const dismissed = created.dismiss(THIRD, LEON, LATER);

      expect(dismissed.resolvedAt).toEqual(LATER);
      expect(ended(dismissed).resolvedAt).toEqual(LATER);
    });

    it('does not resolve while a message waits for the agent, even when the proposed task was created', () => {
      const asked = accepted(
        proposing().addMessage({
          by: LEON,
          body: ChatMessageBody.of('Why that delay?'),
          at: LATER,
        }),
      );

      expect(asked.resolvedAt).toBeNull();
      expect(ended(asked).resolvedAt).toBeNull();
    });

    it('resolves when a proposal accepted before its run ended became a task after', () => {
      const endedFirst = ended(proposing().accept(SECOND, LEON, LATER));

      expect(endedFirst.resolvedAt).toBeNull();
      expect(
        endedFirst.proposalBecame(SECOND, TaskId.of('task_1'), LATER)
          .resolvedAt,
      ).toEqual(LATER);
    });

    it('opens again when the person writes after it was resolved, and stays open when the run ends', () => {
      const written = accepted(proposing()).addMessage({
        by: LEON,
        body: ChatMessageBody.of('Why that delay?'),
        at: LATER,
      });

      expect(written.resolvedAt).toBeNull();
      expect(ended(written).resolvedAt).toBeNull();
    });

    it('opens again when a task could not be made for a proposal after it was resolved', () => {
      const resolved = proposingTwice()
        .accept(THIRD, LEON, LATER)
        .accept(SECOND, LEON, LATER)
        .proposalBecame(SECOND, TaskId.of('task_1'), LATER);

      expect(resolved.resolvedAt).toEqual(LATER);
      const failedAt = new Date('2026-09-15T12:00:00.000Z');
      const failed = resolved.recordAcceptanceFailure(THIRD, failedAt);

      expect(failed.resolvedAt).toBeNull();
      expect(failed.reopenedAt).toEqual(failedAt);
    });

    it('keeps its resolution when a run ends without a session', () => {
      const failed = working().resolve(LEON, NOW).runEnded(RunId.of('run_1'), {
        session: null,
        claimedBy: null,
        lastWordsAt: null,
        endedAt: LATER,
      }).chat;

      expect(failed.resolvedAt).toEqual(NOW);
    });
  });

  describe('setting up configuration', () => {
    const settingUp = () =>
      Chat.start({
        lines: [],
        workspaceId: WorkspaceId.of('ws_1'),
        teamId: TeamId.of('team_1'),
        startedBy: LEON,
        harness: HarnessId.of('claude-code'),
        repositories: [Repository.of('acme/api')],
        body: ChatMessageBody.fromInput('Set up our configuration.'),
        setup: ConfigFolder.of({
          repository: 'acme/infra',
          folder: 'spotlight',
        }),
        now: NOW,
        newId: () => 'chat_1',
      }).assignRun(RunId.of('run_1'), NOW);

    const URL = PullRequestUrl.of('https://github.com/acme/infra/pull/12');

    it('reads every repository it checked out, and pushes only to the configuration’s', () => {
      const chat = settingUp();

      expect(chat.repositoryNamed('api')?.value).toBe('acme/api');
      expect(chat.pushableNamed('api')).toBeNull();
      expect(chat.pushableNamed('infra')?.value).toBe('acme/infra');
    });

    it('lets the run working it open the setup pull request, in its repository', () => {
      expect(
        settingUp().mayOpenSetupFrom(RunId.of('run_1')).repository.value,
      ).toBe('acme/infra');
      expect(() => settingUp().mayOpenSetupFrom(RunId.of('run_2'))).toThrow(
        InvalidChatTransitionError,
      );
    });

    it('checks out the configuration’s repository first', () => {
      expect(settingUp().repositories.map((each) => each.value)).toEqual([
        'acme/infra',
        'acme/api',
      ]);
    });

    it('keeps the pull request its run opened', () => {
      const opened = settingUp().openSetup(RunId.of('run_1'), URL, LATER);

      expect(opened.setup?.pullRequest?.equals(URL)).toBe(true);
    });

    it('rejects a pull request in another repository', () => {
      expect(() =>
        settingUp().openSetup(
          RunId.of('run_1'),
          PullRequestUrl.of('https://github.com/acme/api/pull/3'),
          LATER,
        ),
      ).toThrow(InvalidChatTransitionError);
    });

    it('rejects a run that no longer works the chat', () => {
      expect(() =>
        settingUp().openSetup(RunId.of('run_2'), URL, LATER),
      ).toThrow(InvalidChatTransitionError);
    });

    it('rejects a chat that sets nothing up', () => {
      expect(() =>
        started()
          .assignRun(RunId.of('run_1'), NOW)
          .openSetup(RunId.of('run_1'), URL, LATER),
      ).toThrow(NotASetupChatError);
    });

    it('keeps the first pull request, opening no second', () => {
      const once = settingUp().openSetup(RunId.of('run_1'), URL, LATER);
      once.pullEvents();

      const again = once.openSetup(
        RunId.of('run_1'),
        PullRequestUrl.of('https://github.com/acme/infra/pull/13'),
        LATER,
      );

      expect(again.setup?.pullRequest?.equals(URL)).toBe(true);
      expect(again.pullEvents()).toEqual([]);
    });

    it('stays open on read, as only merging its pull request resolves it', () => {
      const answered = settingUp().runEnded(RunId.of('run_1'), {
        session: HarnessSession.of('session_1'),
        claimedBy: null,
        lastWordsAt: null,
        endedAt: LATER,
      }).chat;

      expect(answered.markRead(LEON, LATEST).resolvedAt).toBeNull();
    });

    it('resolves once its pull request is merged', () => {
      const opened = settingUp().openSetup(RunId.of('run_1'), URL, LATER);
      opened.pullEvents();

      const merged = opened.setupPullRequestClosed(URL, true, MERGED_AT);

      expect(merged.resolvedAt).toEqual(MERGED_AT);
      expect(merged.unread).toBe(false);
      expect(merged.pullEvents()).toEqual([
        new SetupPullRequestMerged(merged.id, merged.workspaceId, LEON),
      ]);
    });

    it('stays open while its pull request closes unmerged, or another one merges', () => {
      const opened = settingUp().openSetup(RunId.of('run_1'), URL, LATER);

      expect(opened.setupPullRequestClosed(URL, false, MERGED_AT)).toBe(opened);
      expect(
        opened.setupPullRequestClosed(
          PullRequestUrl.of('https://github.com/acme/infra/pull/13'),
          true,
          MERGED_AT,
        ),
      ).toBe(opened);
    });

    it('resolves nothing before its pull request opens', () => {
      const unopened = settingUp();

      expect(unopened.setupPullRequestClosed(URL, true, MERGED_AT)).toBe(
        unopened,
      );
    });
  });
  describe('saying what changed', () => {
    const WORKSPACE = WorkspaceId.of('ws_1');
    const RUN = RunId.of('run_1');

    it('says a message was sent', () => {
      const sent = started().addMessage({
        by: LEON,
        body: ChatMessageBody.of('And then?'),
        at: LATER,
      });

      expect(sent.pullEvents().slice(-1)[0]).toEqual(
        new ChatMessageSent(sent.id, WORKSPACE, SECOND, LEON),
      );
    });

    it('says a run ended, and whether it kept its session', () => {
      expect(working().runEndedWithoutSession(RUN).pullEvents()).toEqual([
        new ChatRunEnded(working().id, WORKSPACE, LEON, RUN, false),
      ]);
      expect(
        working()
          .runEnded(RUN, {
            session: HarnessSession.of('session_1'),
            claimedBy: null,
            lastWordsAt: null,
            endedAt: LATER,
          })
          .chat.pullEvents(),
      ).toEqual([new ChatRunEnded(working().id, WORKSPACE, LEON, RUN, true)]);
    });

    it('says only that a run did not start, not that it ended', () => {
      expect(working().runNotStarted(RUN).pullEvents()).toEqual([
        new ChatRunNotStarted(working().id, WORKSPACE, LEON, RUN),
      ]);
    });

    it('says messages were acknowledged once, not again', () => {
      const asked = working().addMessage({
        by: LEON,
        body: ChatMessageBody.of('And then?'),
        at: LATER,
      });
      asked.pullEvents();
      const acknowledged = asked.acknowledgeUpTo(RUN, SECOND, LATER);

      expect(acknowledged.pullEvents()).toEqual([
        new ChatMessagesAcknowledged(asked.id, WORKSPACE, LEON, RUN, SECOND),
      ]);
      expect(
        acknowledged.acknowledgeUpTo(RUN, SECOND, LATER).pullEvents(),
      ).toEqual([]);
    });

    it('says a task was proposed, and what became of the proposal', () => {
      const proposed = working().propose({
        runId: RUN,
        placement: ProposalPlacement.of({
          lineId: LineId.of('line_1'),
          stationId: StationId.of('station_1'),
        }),
        title: TaskTitle.of('Back off exponentially'),
        description: null,
        base: null,
        at: LATER,
      });

      expect(proposed.pullEvents()).toEqual([
        new TaskProposed(proposed.id, WORKSPACE, LEON, SECOND, RUN),
      ]);

      const accepted = proposing().accept(SECOND, LEON, LATER);
      accepted.pullEvents();

      expect(
        accepted
          .proposalBecame(SECOND, TaskId.of('task_1'), LATER)
          .pullEvents(),
      ).toEqual([
        new ChatResolved(accepted.id, WORKSPACE, LEON, LATER),
        new ProposalBecameTask(
          accepted.id,
          WORKSPACE,
          LEON,
          SECOND,
          TaskId.of('task_1'),
        ),
      ]);
      expect(
        accepted.recordAcceptanceFailure(SECOND, LATER).pullEvents(),
      ).toEqual([
        new ProposalAcceptanceFailed(accepted.id, WORKSPACE, LEON, SECOND),
      ]);
    });
  });
  describe('opening a pull request of its own', () => {
    const URL = PullRequestUrl.of('https://github.com/acme/api/pull/7');
    const opened = () =>
      working().openedPullRequest({
        runId: RunId.of('run_1'),
        title: 'Show video icons',
        repository: Repository.of('acme/api'),
        pullRequest: ChatPullRequest.of({
          task: TaskId.of('task_1'),
          url: URL,
        }),
        at: LATER,
      });

    it('pushes to each repository it checked out', () => {
      expect(working().pushableNamed('api')?.value).toBe('acme/api');
      expect(working().pushableNamed('billing')).toBeNull();
    });

    it('opens one only from its current run, and only in a repository it checked out', () => {
      expect(() =>
        working().mayOpenPullRequestFrom(RunId.of('run_2'), 'api'),
      ).toThrow(InvalidChatTransitionError);
      expect(() =>
        working().mayOpenPullRequestFrom(RunId.of('run_1'), 'acme/billing'),
      ).toThrow(/has no checkout of acme\/billing/);
      expect(
        working().mayOpenPullRequestFrom(RunId.of('run_1'), 'api').value,
      ).toBe('acme/api');
    });

    it('takes its only repository when the agent names none', () => {
      expect(
        working().mayOpenPullRequestFrom(RunId.of('run_1'), null).value,
      ).toBe('acme/api');
    });

    it('keeps the pull request and its task, and says so once', () => {
      const chat = opened();
      const message = firstOf(chat.messages.slice(-1));

      expect(message?.kind).toBe('opened');
      expect(message?.unacknowledged).toBe(false);
      expect(chat.pullRequests.map((each) => each.task.value)).toEqual([
        'task_1',
      ]);
      expect(chat.pullEvents().slice(-1)).toEqual([
        new ChatPullRequestOpened(
          chat.id,
          chat.workspaceId,
          LEON,
          TaskId.of('task_1'),
        ),
      ]);
    });

    it('keeps a pull request whose address names the repository another way, after its run ended', () => {
      const ended = working().runEnded(RunId.of('run_1'), {
        session: HarnessSession.of('session_1'),
        claimedBy: null,
        lastWordsAt: null,
        endedAt: LATER,
      }).chat;
      const kept = ended.openedPullRequest({
        runId: RunId.of('run_1'),
        title: 'Show video icons',
        repository: Repository.of('acme/api'),
        pullRequest: ChatPullRequest.of({
          task: TaskId.of('task_1'),
          url: PullRequestUrl.of('https://github.com/acme/api-renamed/pull/7'),
        }),
        at: LATEST,
      });

      expect(kept.pullRequests).toHaveLength(1);
    });

    it('keeps no pull request from a repository it did not check out', () => {
      expect(() =>
        working().openedPullRequest({
          runId: RunId.of('run_1'),
          title: 'Elsewhere',
          repository: Repository.of('acme/billing'),
          pullRequest: ChatPullRequest.of({
            task: TaskId.of('task_1'),
            url: PullRequestUrl.of('https://github.com/acme/billing/pull/1'),
          }),
          at: LATER,
        }),
      ).toThrow(/is not a repository of chat/);
    });

    it('answers the same pull request again without a second message', () => {
      const chat = opened();
      chat.pullEvents();
      const again = chat.openedPullRequest({
        runId: RunId.of('run_1'),
        title: 'Show video icons',
        repository: Repository.of('acme/api'),
        pullRequest: ChatPullRequest.of({
          task: TaskId.of('task_1'),
          url: URL,
        }),
        at: LATEST,
      });

      expect(again.messages).toHaveLength(chat.messages.length);
      expect(again.pullEvents()).toEqual([]);
    });

    it('opens another pull request in the same repository for another task', () => {
      const twice = opened().openedPullRequest({
        runId: RunId.of('run_1'),
        title: 'Show audio icons',
        repository: Repository.of('acme/api'),
        pullRequest: ChatPullRequest.of({
          task: TaskId.of('task_2'),
          url: PullRequestUrl.of('https://github.com/acme/api/pull/8'),
        }),
        at: LATEST,
      });

      expect(twice.pullRequests.map((each) => each.task.value)).toEqual([
        'task_1',
        'task_2',
      ]);
    });

    it('wakes for what happens to the pull request, unless it is only told', () => {
      const ended = opened().runEnded(RunId.of('run_1'), {
        session: HarnessSession.of('session_1'),
        claimedBy: null,
        lastWordsAt: null,
        endedAt: LATER,
      }).chat;

      const told = ended.heard({
        task: TaskId.of('task_1'),
        body: ChatMessageBody.of('The pull request was merged.'),
        wakes: false,
        at: LATEST,
      });
      const woken = ended.heard({
        task: TaskId.of('task_1'),
        body: ChatMessageBody.of('Checks failed on web.'),
        wakes: true,
        at: LATEST,
      });

      expect(told.wantsFollowUp).toBe(false);
      expect(woken.wantsFollowUp).toBe(true);
      expect(woken.messages.slice(-1)[0]?.kind).toBe('happened');
      expect(woken.messages.slice(-1)[0]?.author).toBeNull();
      expect(woken.pullEvents().slice(-1)).toEqual([
        new ChatHeardFromTask(
          woken.id,
          woken.workspaceId,
          LEON,
          TaskId.of('task_1'),
        ),
      ]);
    });
  });
});
