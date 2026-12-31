import type { TeamAgent } from '@agents/application/ports/agents.port';
import type {
  HarnessCatalogueEntry,
  HarnessLaunchPort,
} from '@runs/application/ports/harness-launch.port';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { StartChatCommand } from '@work/application/commands/chat.commands';
import { StartChatHandler } from '@work/application/commands/handlers/start-chat.handler';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import type { FilesLoader } from '@work/application/services/files-loader.service';
import { agentsOf } from '@work/application/services/named-agents.fake-spec';
import type { TracesLoader } from '@work/application/services/traces-loader.service';
import type {
  SeenTeam,
  WorkAccess,
} from '@work/application/services/work-access.service';
import type { Chat } from '@work/domain/aggregates/chat.aggregate';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import { describe, expect, it, vi } from 'vitest';

const NOW = new Date('2026-10-11T09:00:00.000Z');

const agentOf = (id: string, teamId: string) =>
  partial<TeamAgent>({
    id: AgentId.of(id),
    teamId: TeamId.of(teamId),
    harness: null,
  });

const JUNO = agentOf('agent_juno', 'team_1');
const ELSEWHERE = agentOf('agent_milo', 'team_2');

const starting = ({ member = true }: { member?: boolean } = {}) => {
  const added: Chat[] = [];
  const handler = new StartChatHandler(
    partial<WorkAccess>({
      seenTeam: vi.fn(async () =>
        member
          ? partial<SeenTeam>({
              teamId: TeamId.of('team_1'),
              workspaceId: WorkspaceId.of('ws_1'),
              slug: 'acme',
              teamKey: 'core',
            })
          : null,
      ),
    }),
    partial<ChatRepository>({
      add: vi.fn(async (chat: Chat) => {
        added.push(chat);
      }),
    }),
    partial<FilesLoader>({
      handedOver: vi.fn(async () => []),
      takenIn: vi.fn(async () => undefined),
    }),
    partial<TracesLoader>({ shared: vi.fn(async () => []) }),
    partial<LineMapsPort>({ ofTeam: async () => [] }),
    {
      takenUp: vi.fn(async (chat: Chat) => chat),
    },
    partial<HarnessLaunchPort>({
      catalogue: () => [partial<HarnessCatalogueEntry>({ id: 'claude-code' })],
    }),
    agentsOf([JUNO, ELSEWHERE]),
    { generate: () => 'chat_1' },
    partial<ClockPort>({ now: () => NOW }),
    partial<TransactionPort>({
      inTransaction: <T>(work: () => Promise<T>) => work(),
    }),
  );

  return { handler, added };
};

const saying = (body: string, agentId = 'agent_juno') =>
  new StartChatCommand(
    'team_1',
    agentId,
    'user_1',
    'claude-code',
    null,
    null,
    ['acme/api'],
    body,
  );

describe('StartChatHandler', () => {
  it('starts a chat in the repositories it names', async () => {
    const { handler, added } = starting();

    await expect(handler.execute(saying('Plan the import.'))).resolves.toBe(
      'chat_1',
    );
    expect(added[0]?.repositories.map((each) => each.value)).toEqual([
      'acme/api',
    ]);
    expect(added[0]?.scope.agent).toEqual(JUNO.id);
  });

  it.each(['agent_gone', 'agent_milo'])(
    'starts nothing with %s, which is no agent of the team',
    async (agentId) => {
      const { handler, added } = starting();

      await expect(
        handler.execute(saying('Plan the import.', agentId)),
      ).rejects.toThrow('not found');
      expect(added).toEqual([]);
    },
  );

  it('starts nothing on a team that is not the caller’s', async () => {
    const { handler, added } = starting({ member: false });

    await expect(handler.execute(saying('Plan the import.'))).resolves.toBe(
      null,
    );
    expect(added).toEqual([]);
  });

  it('keeps nothing when the chat itself is refused', async () => {
    const { handler, added } = starting();

    await expect(handler.execute(saying('   '))).rejects.toBeDefined();
    expect(added).toEqual([]);
  });
});
