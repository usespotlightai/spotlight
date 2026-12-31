import type {
  AgentsPort,
  TeamAgent,
} from '@agents/application/ports/agents.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { LineName } from '@shared-kernel/domain/value-objects/line-name.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { StationName } from '@shared-kernel/domain/value-objects/station-name.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { BindableChatEvent } from '@work/application/contracts/bindable-chat-events.contract';
import { NotifyChannel } from '@work/application/events/handlers/notify-channel.handler';
import type {
  ChannelNoticeDto,
  ChannelNoticesPort,
} from '@work/application/ports/channel-notices.port';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import type { RunJournalReaderPort } from '@work/application/ports/run-journal-reader.port';
import {
  requestedBy,
  runEnded,
  runExhausted,
  cannedJournalReadings as runJournalReadings,
} from '@work/application/ports/runs.fake-spec';
import { ChannelReplies } from '@work/application/rendering/channel-replies';
import { Chat } from '@work/domain/aggregates/chat.aggregate';
import { ChatRunAssigned } from '@work/domain/events/chat-run-assigned.event';
import { ChatRunEnded } from '@work/domain/events/chat-run-ended.event';
import { ChatRunNotStarted } from '@work/domain/events/chat-run-not-started.event';
import { ChatStarted } from '@work/domain/events/chat-started.event';
import { ProposalDismissed } from '@work/domain/events/proposal-dismissed.event';
import { TaskOpened } from '@work/domain/events/task-opened.event';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import { ChatMark } from '@work/domain/value-objects/chat-mark.vo';
import { ChatMessageBody } from '@work/domain/value-objects/chat-message-body.vo';
import { HarnessSession } from '@work/domain/value-objects/harness-session.vo';
import type { LineMap } from '@work/domain/value-objects/line-map.vo';
import { Mark } from '@work/domain/value-objects/mark.vo';
import { MessagePosition } from '@work/domain/value-objects/message-position.vo';
import { ProposalOrigin } from '@work/domain/value-objects/proposal-origin.vo';
import { ProposalPlacement } from '@work/domain/value-objects/proposal-placement.vo';
import type { Station } from '@work/domain/value-objects/station.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { describe, expect, it, vi } from 'vitest';

const NOW = new Date('2026-11-01T09:00:00.000Z');
const ADA = UserId.of('user_ada');
const WORKSPACE = WorkspaceId.of('ws_1');
const RUN = RunId.of('run_1');
const SECOND = MessagePosition.of(1);
const MARKS = [
  ChatMark.finding(Mark.of('slack.thread', 'C1:1700.1')),
  ChatMark.ambient(Mark.of('slack.channel', 'C1')),
];

const started = (marks: readonly ChatMark[] = MARKS) =>
  Chat.start({
    agent: AgentId.of('agent_juno'),
    lines: [],
    workspaceId: WORKSPACE,
    teamId: TeamId.of('team_1'),
    startedBy: ADA,
    harness: HarnessId.of('claude-code'),
    body: ChatMessageBody.fromInput('Why do retries fail?'),
    marks,
    now: NOW,
    newId: () => 'chat_1',
  });

const proposing = () =>
  started()
    .assignRun(RUN, NOW)
    .propose({
      runId: RUN,
      placement: ProposalPlacement.of({
        lineId: LineId.of('line_1'),
        stationId: StationId.of('station_1'),
      }),
      title: TaskTitle.of('Back off exponentially'),
      description: null,
      base: null,
      at: NOW,
    });

const subject = (chat: Chat) => requestedBy.chat(chat.id.value);

const notifying = (chat: Chat) => {
  const notify = vi.fn(
    async (_notice: ChannelNoticeDto, _event: BindableChatEvent) => undefined,
  );
  const handler = new NotifyChannel(
    partial<ChatRepository>({ find: vi.fn(async () => chat) }),
    partial<LineMapsPort>({
      find: vi.fn(async () =>
        partial<LineMap>({
          name: LineName.of('Delivery'),
          stationAt: () =>
            partial<Station>({ name: StationName.of('Implementation') }),
        }),
      ),
    }),
    { notify } satisfies ChannelNoticesPort,
    partial<RunJournalReaderPort>({
      attemptsOfRun: async () => [],
    }),
    runJournalReadings({ lastWordsIn: () => said }),
    partial<AgentsPort>({
      find: async (id) => partial<TeamAgent>({ id, name: 'Juno' }),
    }),
  );

  return { handler, notify };
};

let said: string | null = null;

const completed = (chat: Chat, lastWords: string | null) => {
  said = lastWords;

  return runEnded({
    runId: RUN.value,
    workspaceId: WORKSPACE.value,
    requester: subject(chat),
    endedAt: NOW.toISOString(),
  });
};

const ended = (chat: Chat, keptSession: boolean) =>
  new ChatRunEnded(chat.id, WORKSPACE, chat.startedBy, RUN, keptSession);

const SUMMARY = RunId.of('run_2');

const summarizing = () =>
  started()
    .assignRun(RUN, NOW)
    .runEnded(RUN, {
      session: HarnessSession.of('session_1'),
      claimedBy: null,
      lastWordsAt: null,
      endedAt: NOW,
    })
    .chat.summarize(SUMMARY, 'size');

const asked = (chat: Chat) =>
  chat.addMessage({
    by: ADA,
    body: ChatMessageBody.of('Are you there?'),
    at: NOW,
  });

const renewed = (chat: Chat) =>
  chat.renewed({
    runId: SUMMARY,
    summary: 'Retries fail on timeouts.',
    harness: HarnessId.of('claude-code'),
    notebookRevision: null,
    at: NOW,
  });

describe('NotifyChannel', () => {
  it('posts the last words of a run back to the thread of the chat', async () => {
    const chat = started();
    const { handler, notify } = notifying(chat);

    await handler.onRunEnded(completed(chat, 'They time out.'));

    expect(notify).toHaveBeenCalledWith(
      {
        workspaceId: 'ws_1',
        teamId: 'team_1',
        marks: [
          { kind: 'slack.thread', value: 'C1:1700.1' },
          { kind: 'slack.channel', value: 'C1' },
        ],
        body: 'They time out.',
        proposals: [],
        chatId: 'chat_1',
        taskId: null,
        agent: { id: 'agent_juno', name: 'Juno' },
      },
      'chat.replied',
    );
  });

  it('lists the open proposals under the answer, with their line and station', async () => {
    const chat = proposing();
    const { handler, notify } = notifying(chat);

    await handler.onRunEnded(completed(chat, 'Here is a plan.'));

    const listed = [
      {
        number: 1,
        title: 'Back off exponentially',
        line: 'Delivery',
        station: 'Implementation',
      },
    ];

    expect(notify.mock.calls[0]?.[0].body).toBe(
      ChannelReplies.answered('Here is a plan.', listed),
    );
    expect(notify.mock.calls[0]?.[0].proposals).toEqual(listed);
  });

  it('says when a run is dispatched for the chat', async () => {
    const chat = started().assignRun(RUN, NOW);
    const { handler, notify } = notifying(chat);

    await handler.onChatRunAssigned(
      new ChatRunAssigned(chat.id, WORKSPACE, chat.startedBy, RUN, []),
    );

    expect(notify).toHaveBeenCalledWith(
      expect.objectContaining({ body: '', chatId: 'chat_1', proposals: [] }),
      'chat.run-assigned',
    );
  });

  it.each([
    ['no run works the chat', started()],
    ['another run follows', started().assignRun(RunId.of('run_2'), NOW)],
  ])(
    'does not say that a run is dispatched once it is over and %s',
    async (_, chat) => {
      const { handler, notify } = notifying(chat);

      await handler.onChatRunAssigned(
        new ChatRunAssigned(chat.id, WORKSPACE, chat.startedBy, RUN, []),
      );

      expect(notify).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['ended', (chat: Chat) => ended(chat, true)],
    ['ended without a session', (chat: Chat) => ended(chat, false)],
    [
      'could not start',
      (chat: Chat) =>
        new ChatRunNotStarted(chat.id, WORKSPACE, chat.startedBy, RUN),
    ],
  ])('says that no run works the chat once its run %s', async (_, event) => {
    const chat = started();
    const { handler, notify } = notifying(chat);

    await handler.onChatRunEnded(event(chat));

    expect(notify.mock.calls.map((call) => [call[1], call[0].body])).toEqual([
      ['chat.run-ended', ''],
    ]);
  });

  it('does not say that a run ended when another one follows it', async () => {
    const chat = started().assignRun(RunId.of('run_2'), NOW);
    const { handler, notify } = notifying(chat);

    await handler.onChatRunEnded(ended(chat, true));

    expect(notify).not.toHaveBeenCalled();
  });

  it.each([
    ['its summary is written', renewed(summarizing()), ['chat.run-ended']],
    [
      'its summary is written and a person waits',
      renewed(asked(summarizing())).assignRun(RunId.of('run_3'), NOW),
      [],
    ],
    [
      'a run gave way and none could follow',
      asked(summarizing()).yields(SUMMARY),
      ['chat.run-ended'],
    ],
    [
      'a run gave way to a person',
      asked(summarizing()).yields(SUMMARY).assignRun(RunId.of('run_3'), NOW),
      [],
    ],
  ])('tells the channel what is left once %s', async (_, chat, told) => {
    const { handler, notify } = notifying(chat);

    await handler.onChatRunEnded(
      new ChatRunEnded(chat.id, WORKSPACE, null, SUMMARY, false),
    );

    expect(notify.mock.calls.map((call) => call[1])).toEqual(told);
  });

  it('posts nothing for a chat that did not come from a channel', async () => {
    const chat = started([]);
    const { handler, notify } = notifying(chat);

    await handler.onRunEnded(completed(chat, 'They time out.'));
    await handler.onChatStarted(
      new ChatStarted(chat.id, WORKSPACE, chat.teamId, ADA, ADA, NOW),
    );
    await handler.onChatRunEnded(ended(chat, true));

    expect(notify).not.toHaveBeenCalled();
  });

  it('says it started, and says when a run could not finish', async () => {
    const chat = started();
    const { handler, notify } = notifying(chat);

    await handler.onChatStarted(
      new ChatStarted(chat.id, WORKSPACE, chat.teamId, ADA, ADA, NOW),
    );
    await handler.onRunEnded(
      runExhausted({
        runId: RUN.value,
        workspaceId: WORKSPACE.value,
        requester: subject(chat),
        attempt: 1,
        expiredLeases: 0,
        endedAt: NOW.toISOString(),
      }),
    );

    expect(notify.mock.calls.map((call) => [call[1], call[0].body])).toEqual([
      ['chat.started', ''],
      ['chat.replied', ChannelReplies.failed],
    ]);
  });

  it('says when a run of the chat could not start', async () => {
    const chat = started();
    const { handler, notify } = notifying(chat);

    await handler.onRunNotStarted(
      new ChatRunNotStarted(chat.id, WORKSPACE, chat.startedBy, RUN),
    );

    expect(notify.mock.calls[0]?.[0].body).toBe(ChannelReplies.failed);
  });

  it('links the task a proposal became, and says when one was dismissed', async () => {
    const chat = proposing();
    const { handler, notify } = notifying(chat);

    await handler.onTaskOpened(
      new TaskOpened(
        TaskId.of('task_9'),
        WORKSPACE,
        chat.teamId,
        LineId.of('line_1'),
        StationId.of('station_1'),
        chat.startedBy,
        NOW,
        false,
        ProposalOrigin.inChat({ chatId: chat.id, position: SECOND }),
      ),
    );
    await handler.onProposalDismissed(
      new ProposalDismissed(chat.id, WORKSPACE, chat.startedBy, SECOND),
    );

    expect(
      notify.mock.calls.map((call) => [call[0].body, call[0].taskId]),
    ).toEqual([
      [ChannelReplies.created('Back off exponentially'), 'task_9'],
      [ChannelReplies.dismissed('Back off exponentially'), null],
    ]);
  });
});
