import type { TeamAgent } from '@agents/application/ports/agents.port';
import type {
  HarnessCatalogueEntry,
  HarnessLaunchPort,
} from '@runs/application/ports/harness-launch.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { ReplyInThreadCommand } from '@work/application/commands/chat.commands';
import { ReplyInThreadHandler } from '@work/application/commands/handlers/reply-in-thread.handler';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import type { ProcessedEventsPort } from '@work/application/ports/processed-events.port';
import type { FilesLoader } from '@work/application/services/files-loader.service';
import {
  agentsOf,
  namedAgentsOf,
} from '@work/application/services/named-agents.fake-spec';
import { TeamThreads } from '@work/application/services/team-threads.service';
import type { WorkAccess } from '@work/application/services/work-access.service';
import { Chat } from '@work/domain/aggregates/chat.aggregate';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import { ChatMessageBody } from '@work/domain/value-objects/chat-message-body.vo';
import { ChatTitle } from '@work/domain/value-objects/chat-title.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-12-27T09:00:00.000Z');
const TEAM = TeamId.of('team_1');
const WORKSPACE = WorkspaceId.of('ws_1');
const JUNO = partial<TeamAgent>({
  id: AgentId.of('agent_juno'),
  workspaceId: WORKSPACE,
  teamId: TEAM,
  name: 'Juno',
  harness: null,
  model: null,
  effort: null,
  repositories: 'all',
});

const replying = ({ member = true }: { member?: boolean } = {}) => {
  let ids = 0;
  const main = Chat.openMain({
    workspaceId: WORKSPACE,
    teamId: TEAM,
    agent: JUNO.id,
    title: ChatTitle.of('Juno'),
    now: NOW,
    newId: () => 'chat_main',
  }).addMessage({
    by: UserId.of('user_ada'),
    body: ChatMessageBody.of('The deploy is red'),
    at: NOW,
  });
  const threads: Chat[] = [];
  const taken = new Set<string>();
  const handler = new ReplyInThreadHandler(
    new TeamThreads(
      partial<WorkAccess>({ opensChat: async () => member }),
      agentsOf([JUNO]),
      namedAgentsOf({ agents: [JUNO] }),
      partial<LineMapsPort>({ ofTeam: async () => [] }),
      partial<HarnessLaunchPort>({
        catalogue: () => [
          partial<HarnessCatalogueEntry>({ id: 'claude-code' }),
        ],
      }),
      {
        generate: () => {
          ids += 1;
          return `chat_${ids}`;
        },
      },
    ),
    partial<ChatRepository>({
      mainOf: async () => main,
      threadFrom: async (_, position) =>
        threads.find((each) => each.scope.startedFrom?.equals(position)) ??
        null,
      add: async (chat) => {
        threads.push(chat);
      },
      save: async (chat) => {
        threads.splice(0, 1, chat);
      },
    }),
    partial<FilesLoader>({
      handedOver: async () => [],
      takenIn: async () => undefined,
    }),
    { takenUp: async (chat) => chat },
    { now: () => NOW, sleep: async () => {} },
    { inTransaction: (work) => work() },
    partial<ProcessedEventsPort>({
      markProcessed: async (_, key) => {
        const isNew = !taken.has(key);
        taken.add(key);
        return isNew;
      },
    }),
  );
  const at = present(main.messages.find((each) => each.author !== null))
    .position.value;

  return {
    threads,
    at,
    reply: (
      body: string,
      position = at,
      team = 'team_1',
      messageId: string | null = null,
    ) =>
      handler.execute(
        new ReplyInThreadCommand(
          team,
          'agent_juno',
          position,
          'user_ada',
          body,
          [],
          null,
          messageId,
        ),
      ),
  };
};

describe('ReplyInThreadHandler', () => {
  it('starts the thread of a message with the first reply', async () => {
    const { reply, threads, at } = replying();

    await reply('Which test was it?');

    expect(threads).toHaveLength(1);
    expect(threads[0]?.scope.kind).toBe('thread');
    expect(threads[0]?.scope.startedFrom?.value).toBe(at);
    expect(threads[0]?.harness?.equals(HarnessId.of('claude-code'))).toBe(true);
  });

  it('names the thread by the message it is about, not by the reply', async () => {
    const { reply, threads } = replying();

    await reply('Yes, please look into this one now.');

    expect(threads[0]?.title.value).toBe('The deploy is red');
  });

  it('takes a reply that is sent again once', async () => {
    const { reply, threads, at } = replying();

    const first = await reply('Which test was it?', at, 'team_1', 'message_1');
    const again = await reply('Which test was it?', at, 'team_1', 'message_1');

    expect(again).toBe(first);
    expect(threads).toHaveLength(1);
    expect(threads[0]?.messages).toHaveLength(1);
  });

  it('writes the next reply in the same thread', async () => {
    const { reply, threads } = replying();

    const first = await reply('Which test was it?');
    const second = await reply('And who broke it?');

    expect(second).toBe(first);
    expect(threads).toHaveLength(1);
    expect(threads[0]?.messages.map((each) => each.body.value)).toEqual([
      'Which test was it?',
      'And who broke it?',
    ]);
  });

  it('refuses a message that is not there, and one who is not on the team', async () => {
    await expect(replying().reply('Hello?', 40)).rejects.toThrow('not found');
    await expect(replying({ member: false }).reply('Hello?')).rejects.toThrow(
      'not found',
    );
    await expect(
      replying().reply('Hello?', undefined, 'team_2'),
    ).rejects.toThrow('not found');
  });
});
