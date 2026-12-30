import type {
  CeilingHold,
  TeamAgent,
} from '@agents/application/ports/agents.port';
import type { PersonReaderPort } from '@identity/application/ports/person-reader.port';
import type { TeamDirectoryPort } from '@identity/application/ports/team-directory.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { Tool } from '@shared-kernel/domain/value-objects/tool.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { NoticesPort } from '@work/application/ports/notices.port';
import { AgentInbox } from '@work/application/services/agent-inbox.service';
import { agentsOf } from '@work/application/services/named-agents.fake-spec';
import { Chat } from '@work/domain/aggregates/chat.aggregate';
import type { Goal } from '@work/domain/aggregates/goal.aggregate';
import {
  approvedGoal,
  proposedGoal,
} from '@work/domain/aggregates/goals.fake-spec';
import { ChatDeleted } from '@work/domain/events/chat-deleted.event';
import { ChatMessageSent } from '@work/domain/events/chat-message-sent.event';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import { AgentQuestion } from '@work/domain/value-objects/agent-question';
import { ApprovalNeeded } from '@work/domain/value-objects/approval-needed.vo';
import { ApprovalSubject } from '@work/domain/value-objects/approval-subject.vo';
import { ChatId } from '@work/domain/value-objects/chat-id.vo';
import { ChatMessageBody } from '@work/domain/value-objects/chat-message-body.vo';
import { ChatTitle } from '@work/domain/value-objects/chat-title.vo';
import { MessagePosition } from '@work/domain/value-objects/message-position.vo';
import { NotePosition } from '@work/domain/value-objects/note-position.vo';
import { NoticeLink } from '@work/domain/value-objects/notice-link.vo';
import { ProposalPlacement } from '@work/domain/value-objects/proposal-placement.vo';
import { TaskQuestion } from '@work/domain/value-objects/task-question.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { ToolCall } from '@work/domain/value-objects/tool-call.vo';
import { ToolInputs } from '@work/domain/value-objects/tool-inputs.vo';
import { describe, expect, it, vi } from 'vitest';

const NOW = new Date('2026-12-27T09:00:00.000Z');
const TEAM = TeamId.of('team_1');
const WORKSPACE = WorkspaceId.of('ws_1');
const JUNO = AgentId.of('agent_juno');
const ADA = UserId.of('user_ada');

const main = () =>
  Chat.openMain({
    workspaceId: WORKSPACE,
    teamId: TEAM,
    agent: JUNO,
    title: ChatTitle.of('Juno'),
    now: NOW,
    newId: () => 'chat_1',
  });

const opened = {
  workspaceId: WORKSPACE,
  teamId: TEAM,
  startedBy: ADA,
  agent: JUNO,
  harness: HarnessId.of('claude-code'),
  body: ChatMessageBody.of('Hi'),
  lines: [],
  now: NOW,
};

const thread = () =>
  Chat.startThread({ ...opened, newId: () => 'chat_thread' });

const threadOfAQuestion = () =>
  Chat.openThread({
    id: ChatId.of('chat_question'),
    workspaceId: WORKSPACE,
    teamId: TEAM,
    agent: JUNO,
    question: TaskQuestion.of(TaskId.of('task_1'), NotePosition.of(2)),
    title: ChatTitle.of('Which region?'),
    now: NOW,
  });

const own = () => Chat.start({ ...opened, newId: () => 'chat_2' });

const RUN = RunId.of('run_1');

const withProposal = (chat: Chat) =>
  chat.assignRun(RUN, NOW).propose({
    runId: RUN,
    placement: ProposalPlacement.of({
      lineId: LineId.of('line_1'),
      stationId: StationId.of('station_1'),
    }),
    title: TaskTitle.of('Fix the export test'),
    description: null,
    base: null,
    at: NOW,
  });

const withApproval = (chat: Chat) =>
  chat.assignRun(RUN, NOW).clearFor({
    subject: ApprovalSubject.toolCall(
      ToolCall.of(Tool.of('linear.close'), ToolInputs.of({ issue: 'ENG-12' })),
    ),
    needed: ApprovalNeeded.of('linear.close', 'It closes the issue.'),
    body: ChatMessageBody.of('Shall I close it?'),
    intent: null,
    by: RUN,
    at: NOW,
  }).chat;

const lastOf = (chat: Chat): MessagePosition =>
  chat.messages[chat.messages.length - 1].position;

const inboxOf = (
  chat: Chat | null,
  hasAgent = true,
  hold: CeilingHold = 'none',
  goal: Goal | null = null,
) => {
  const create = vi.fn<NoticesPort['create']>(async () => undefined);
  const resolve = vi.fn<NoticesPort['resolve']>(async () => undefined);
  const resolveEach = vi.fn<NoticesPort['resolveEach']>(async () => undefined);

  return {
    create,
    resolve,
    resolveEach,
    inbox: new AgentInbox(
      partial<ChatRepository>({ find: async () => chat }),
      {
        ...agentsOf(
          hasAgent
            ? [partial<TeamAgent>({ id: JUNO, teamId: TEAM, name: 'Juno' })]
            : [],
        ),
        ceilingHoldOf: async () => hold,
      },
      partial<NoticesPort>({ create, resolve, resolveEach }),
      partial<TeamDirectoryPort>({
        find: async () => ({
          id: TEAM,
          workspaceId: WORKSPACE,
          key: 'web',
          name: 'Web',
          members: [ADA],
        }),
      }),
      partial<PersonReaderPort>({
        findMany: async (ids) =>
          new Map(
            ids.map((id) => [
              id.value,
              { id, name: 'Ada Lovelace', image: null },
            ]),
          ),
      }),
      { now: () => NOW, sleep: async () => {} },
      { find: async () => goal },
    ),
  };
};

describe('AgentInbox, on goals', () => {
  it('asks the team to decide on a goal, and leads to it', async () => {
    const goal = proposedGoal(JUNO);
    const { inbox, create } = inboxOf(null, true, 'none', goal);

    await inbox.goalChanged({ goalId: goal.id });

    expect(create.mock.calls[0]?.[0]).toMatchObject({
      addressee: null,
      headline: 'Juno asks the team',
      points: ['Approve or dismiss the goal “Fix sign-in”.'],
      link: `agents/${JUNO.value}?goal=goal_1`,
    });
  });

  it('asks nothing more once somebody decided', async () => {
    const goal = approvedGoal(JUNO);
    const { inbox, create, resolveEach } = inboxOf(null, true, 'none', goal);

    await inbox.goalChanged({ goalId: goal.id });

    expect(create).not.toHaveBeenCalled();
    expect(
      resolveEach.mock.calls[0]?.[0].over('agent-goal:chat_1:goal_1'),
    ).toBe(true);
  });
});

describe('AgentInbox', () => {
  it('asks the person that the agent mentioned, and nobody without a mention', async () => {
    const chat = main();
    const { inbox, create } = inboxOf(chat);

    await inbox.said(chat, 'The deploy went well.', NOW);

    expect(create).not.toHaveBeenCalled();

    await inbox.said(chat, '@Ada Shall I open it for you?', NOW);

    expect(create.mock.calls[0]?.[0]).toMatchObject({
      addressee: ADA,
      form: 'asked',
      headline: 'Juno asks you',
      link: 'agents/agent_juno',
      points: ['@Ada Shall I open it for you?'],
      cameBackAt: NOW,
    });
  });

  it('stays out of the inbox for a private chat, which is there itself', async () => {
    const chat = own();
    const { inbox, create } = inboxOf(chat);

    await inbox.said(chat, '@Ada Done', NOW);

    expect(create).not.toHaveBeenCalled();
  });

  it.each([
    ['the team chat', main, 'agents/agent_juno'],
    ['a thread', thread, 'agents/agent_juno?thread=chat_thread'],
    [
      'the thread of a question',
      threadOfAQuestion,
      'agents/agent_juno?thread=chat_question',
    ],
    ['a private chat, which is there itself', own, null],
  ])(
    'leads to %s for a mention, a proposal and an approval',
    async (_where, start, link) => {
      const proposing = withProposal(start());
      const asking = withApproval(start());
      const mention = inboxOf(start());
      const proposal = inboxOf(proposing);
      const approval = inboxOf(asking);

      await mention.inbox.said(start(), '@Ada Is that right?', NOW);
      await proposal.inbox.proposed(proposing.id, lastOf(proposing));
      await approval.inbox.asksApproval(asking.id, lastOf(asking));

      const links = [mention, proposal, approval].map(({ create }) =>
        create.mock.calls.map(
          ([notice]) =>
            NoticeLink.of({
              path: notice.link,
              label: notice.linkLabel,
            }).path,
        ),
      );

      expect(links).toEqual(Array(3).fill(link === null ? [] : [link]));
    },
  );

  it('settles the question for the person who replies', async () => {
    const chat = main().addMessage({
      by: ADA,
      body: ChatMessageBody.of('Yes'),
      at: NOW,
    });
    const sent = chat
      .pullEvents()
      .find((event) => event instanceof ChatMessageSent);
    const { inbox, resolve } = inboxOf(chat);

    if (sent instanceof ChatMessageSent) {
      await inbox.answered(sent);
    }

    expect(resolve).toHaveBeenCalledWith(
      expect.objectContaining({ addressee: ADA, form: 'asked', endedAt: NOW }),
    );
  });

  it('settles what was decided or lost its chat, whoever it was for', async () => {
    const chat = main();
    const { inbox, resolveEach } = inboxOf(chat);
    const toDecide = AgentQuestion.toDecide(chat.id, MessagePosition.of(3));
    const other = AgentQuestion.toDecide(chat.id, MessagePosition.of(4));

    await inbox.decided(chat.id, [MessagePosition.of(3)]);
    await inbox.chatGone(new ChatDeleted(chat.id, WORKSPACE, null, TEAM, null));

    const over = resolveEach.mock.calls.map(([each]) => each.over);

    expect(over[0]?.(toDecide)).toBe(true);
    expect(over[0]?.(other)).toBe(false);
    expect(over[1]?.(other)).toBe(true);
    expect(over[1]?.(AgentQuestion.in(chat.id))).toBe(true);
    expect(over[1]?.('agent-asks:chat_2')).toBe(false);
  });

  it('knows who asked in a run, and nobody when several did', () => {
    const asked = (...people: UserId[]) =>
      people
        .reduce(
          (chat, by) =>
            chat.addMessage({ by, body: ChatMessageBody.of('Hi'), at: NOW }),
          main(),
        )
        .assignRun(RunId.of('run_1'), NOW)
        .askerOf(RunId.of('run_1'));

    expect(asked(ADA, ADA)).toEqual(ADA);
    expect(asked(ADA, UserId.of('user_bea'))).toBeNull();
  });

  it('says when the agent starts work again, and who can change it', async () => {
    const { inbox, create } = inboxOf(null, true, 'at-ceiling');
    const reached = {
      kind: 'agents.ceiling-reached.v1' as const,
      agentId: 'agent_juno',
      workspaceId: 'ws_1',
      teamId: 'team_1',
      name: 'Juno',
      month: '2026-12',
      ceiling: 50,
    };

    await inbox.reachedCeiling({ ...reached, managedBy: 'app' });
    await inbox.reachedCeiling({ ...reached, managedBy: 'terraform' });

    expect(create.mock.calls.map(([notice]) => notice.points)).toEqual([
      [
        'It still answers people, and starts work again on January 1. A workspace admin can raise the ceiling.',
      ],
      [
        'It still answers people, and starts work again on January 1. Its ceiling is set in Terraform.',
      ],
    ]);
  });

  it('says what still works close to the ceiling, and settles that by itself', async () => {
    const { inbox, create, resolve } = inboxOf(null, true, 'near-ceiling');
    const at = '2026-12-27T09:00:00.000Z';

    await inbox.restsNearCeiling({
      kind: 'agents.agent-rest-began.v1',
      agentId: 'agent_juno',
      workspaceId: 'ws_1',
      teamId: 'team_1',
      name: 'Juno',
      month: '2026-12',
      ceiling: 50,
      managedBy: 'app',
      at,
    });
    await inbox.restsNoMore({ teamId: 'team_1', agentId: 'agent_juno', at });

    const [notice] = create.mock.calls.map(([each]) => each);

    expect(notice).toMatchObject({
      form: 'advice',
      headline: 'Juno keeps the rest of its monthly ceiling for questions',
      points: [
        'Its routines and follow-ups rest until January 1. It still answers people and questions from tasks. A workspace admin can raise the ceiling.',
      ],
      link: 'agents/agent_juno/settings',
      cameBackAt: new Date(at),
    });
    expect(resolve).toHaveBeenCalledWith(
      expect.objectContaining({
        subject: notice.subject,
        endedAt: new Date(at),
      }),
    );
  });

  it.each(['none', 'near-ceiling', 'at-ceiling'] as const)(
    'tells nobody of a ceiling that no longer holds it back, as it is now: %s',
    async (hold) => {
      const { inbox, create } = inboxOf(null, true, hold);
      const news = {
        agentId: 'agent_juno',
        workspaceId: 'ws_1',
        teamId: 'team_1',
        name: 'Juno',
        month: '2026-12',
        ceiling: 50,
        managedBy: 'app' as const,
      };

      await inbox.restsNearCeiling({
        ...news,
        kind: 'agents.agent-rest-began.v1',
        at: NOW.toISOString(),
      });
      await inbox.reachedCeiling({
        ...news,
        kind: 'agents.ceiling-reached.v1',
      });

      expect(create.mock.calls.map(([notice]) => notice.subject)).toEqual(
        {
          none: [],
          'near-ceiling': ['agent-rest:agent_juno'],
          'at-ceiling': ['agent-ceiling:agent_juno'],
        }[hold],
      );
    },
  );

  it('offers a name only to a team that has no agent', async () => {
    const without = inboxOf(null, false);
    const withOne = inboxOf(null);

    await without.inbox.offerNaming(WORKSPACE, TEAM);
    await withOne.inbox.offerNaming(WORKSPACE, TEAM);

    expect(without.create.mock.calls[0]?.[0].form).toBe('name-agent');
    expect(withOne.create).not.toHaveBeenCalled();
  });
});
