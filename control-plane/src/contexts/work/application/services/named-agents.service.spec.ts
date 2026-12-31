import type { TeamAgent } from '@agents/application/ports/agents.port';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { HarnessModel } from '@shared-kernel/domain/value-objects/harness-model.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { namedAgentsOf } from '@work/application/services/named-agents.fake-spec';
import { withoutAgent } from '@work/domain/aggregates/chat-without-agent.fake-spec';
import { Chat } from '@work/domain/aggregates/chat.aggregate';
import { ChatId } from '@work/domain/value-objects/chat-id.vo';
import { ChatMessageBody } from '@work/domain/value-objects/chat-message-body.vo';
import { ChatTitle } from '@work/domain/value-objects/chat-title.vo';
import { describe, expect, it } from 'vitest';

const JUNO = AgentId.of('agent_1');
const CLAUDE = HarnessId.of('claude-code');
const CODEX = HarnessId.of('codex');
const NOW = new Date('2026-12-27T09:00:00.000Z');

const agent = (over: Partial<TeamAgent> = {}): TeamAgent => ({
  id: JUNO,
  workspaceId: WorkspaceId.of('ws_1'),
  teamId: TeamId.of('team_1'),
  key: 'juno',
  name: 'Juno',
  role: null,
  prompt: null,
  harness: CLAUDE,
  model: HarnessModel.of('agent-model'),
  effort: null,
  repositories: 'all',
  tools: [],
  taskPolicy: { lineIds: [], file: 'propose', maxOpen: 2 },
  paused: false,
  standing: 'active',
  managedBy: 'app',
  ...over,
});

const main = () =>
  Chat.openMain({
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TeamId.of('team_1'),
    agent: JUNO,
    title: ChatTitle.of('Juno'),
    now: NOW,
    newId: () => 'chat_1',
  });

const openedFromOutside = () =>
  Chat.openThread({
    id: ChatId.of('chat_3'),
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TeamId.of('team_1'),
    agent: JUNO,
    title: ChatTitle.of('Checks failed'),
    now: NOW,
  });

const privateChat = (named: AgentId) =>
  Chat.start({
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TeamId.of('team_1'),
    startedBy: UserId.of('user_1'),
    agent: named,
    harness: CLAUDE,
    model: HarnessModel.of('chat-model'),
    body: ChatMessageBody.of('Hello'),
    lines: [],
    now: NOW,
    newId: () => 'chat_2',
  });

const setupOf = async (chat: Chat, agents: readonly TeamAgent[]) => {
  const setup = await namedAgentsOf({ agents }).setupFor(chat);

  return setup && [setup.harness.value, setup.model?.value ?? null];
};

describe('NamedAgents, what the next run of a chat works with', () => {
  it('gives a thread that nobody started what the agent has', async () => {
    const agents = namedAgentsOf({ agents: [agent()] });

    expect(await agents.setupFor(openedFromOutside())).toMatchObject({
      harness: CLAUDE,
      model: { value: 'agent-model' },
    });
  });

  it('follows the agent in its main chat', async () => {
    expect(await setupOf(main(), [agent()])).toEqual([
      'claude-code',
      'agent-model',
    ]);
    expect(await setupOf(main(), [agent({ harness: CODEX })])).toEqual([
      'codex',
      'agent-model',
    ]);
  });

  it('has nothing to work with while the agent has no harness', async () => {
    expect(await setupOf(main(), [agent({ harness: null })])).toBeNull();
  });

  it('keeps the harness of a private chat, and follows the model only on the same harness', async () => {
    expect(await setupOf(privateChat(JUNO), [agent()])).toEqual([
      'claude-code',
      'agent-model',
    ]);
    expect(
      await setupOf(privateChat(JUNO), [agent({ harness: CODEX })]),
    ).toEqual(['claude-code', 'chat-model']);
  });

  it('leaves a chat with no named agent as it is', async () => {
    expect(await setupOf(withoutAgent(privateChat(JUNO)), [agent()])).toEqual([
      'claude-code',
      'chat-model',
    ]);
  });
});
