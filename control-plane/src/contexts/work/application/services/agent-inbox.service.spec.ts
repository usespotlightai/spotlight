import type {
  CeilingHold,
  TeamAgent,
} from '@agents/application/ports/agents.port';
import type { PersonReaderPort } from '@identity/application/ports/person-reader.port';
import type { TeamDirectoryPort } from '@identity/application/ports/team-directory.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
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
import { ChatMessageBody } from '@work/domain/value-objects/chat-message-body.vo';
import { ChatTitle } from '@work/domain/value-objects/chat-title.vo';
import { MessagePosition } from '@work/domain/value-objects/message-position.vo';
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
    const chat = Chat.start({
      workspaceId: WORKSPACE,
      teamId: TEAM,
      startedBy: ADA,
      agent: JUNO,
      harness: HarnessId.of('claude-code'),
      body: ChatMessageBody.of('Hi'),
      lines: [],
      now: NOW,
      newId: () => 'chat_2',
    });
    const { inbox, create } = inboxOf(chat);

    await inbox.said(chat, '@Ada Done', NOW);

    expect(create).not.toHaveBeenCalled();
  });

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
