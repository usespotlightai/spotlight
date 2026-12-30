import type { TeamAgent } from '@agents/application/ports/agents.port';
import type {
  HarnessCatalogueEntry,
  HarnessLaunchPort,
} from '@runs/application/ports/harness-launch.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { StartThreadCommand } from '@work/application/commands/chat.commands';
import { StartThreadHandler } from '@work/application/commands/handlers/start-thread.handler';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import type { FilesLoader } from '@work/application/services/files-loader.service';
import {
  agentsOf,
  namedAgentsOf,
} from '@work/application/services/named-agents.fake-spec';
import { TeamThreads } from '@work/application/services/team-threads.service';
import type { WorkAccess } from '@work/application/services/work-access.service';
import { Chat } from '@work/domain/aggregates/chat.aggregate';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import { Attachment } from '@work/domain/value-objects/attachment.vo';
import { ChatScope } from '@work/domain/value-objects/chat-scope.vo';
import { ChatSetup } from '@work/domain/value-objects/chat-setup.vo';
import { ChatTitle } from '@work/domain/value-objects/chat-title.vo';
import { describe, expect, it, vi } from 'vitest';

const NOW = new Date('2026-12-30T09:00:00.000Z');
const RUN = RunId.of('run_1');
const SETUP = ChatSetup.of({
  harness: HarnessId.of('claude-code'),
  model: null,
  effort: null,
  repositories: [],
});
const LOG = Attachment.of({ id: 'file_log', name: 'build.log', size: 12 });
const JUNO = partial<TeamAgent>({
  id: AgentId.of('agent_juno'),
  workspaceId: WorkspaceId.of('ws_1'),
  teamId: TeamId.of('team_1'),
  name: 'Juno',
  harness: null,
  model: null,
  effort: null,
  repositories: 'all',
});

const starting = ({ member = true, gone = false } = {}) => {
  const main = Chat.openMain({
    workspaceId: JUNO.workspaceId,
    teamId: JUNO.teamId,
    agent: JUNO.id,
    title: ChatTitle.of('Juno'),
    now: NOW,
    newId: () => 'chat_main',
  });
  const threads: Chat[] = [];
  const takenIn = vi.fn(async () => undefined);
  const takenUp = vi.fn(async (chat: Chat) => chat.assignRun(RUN, NOW, SETUP));
  const handler = new StartThreadHandler(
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
      { generate: () => `chat_${threads.length + 1}` },
    ),
    partial<ChatRepository>({
      mainOf: async () => (gone ? null : main),
      add: async (chat) => {
        threads.push(chat);
      },
    }),
    partial<FilesLoader>({
      handedOver: async (_workspace, ids) =>
        ids.includes(LOG.id.value) ? [LOG] : [],
      takenIn,
    }),
    { takenUp },
    { now: () => NOW, sleep: async () => {} },
    { inTransaction: (work) => work() },
  );

  return {
    threads,
    takenIn,
    start: (body = 'What is still open?') =>
      handler.execute(
        new StartThreadCommand(
          'team_1',
          'agent_juno',
          'user_ada',
          body,
          [LOG.id.value],
          'Europe/Luxembourg',
        ),
      ),
  };
};

describe('StartThreadHandler', () => {
  it('starts a thread of the team, named by its first message', async () => {
    const { start, threads } = starting();

    expect(await start()).toBe('chat_1');
    expect(threads[0]?.title.value).toBe('What is still open?');
    expect(threads[0]?.awaitsTitle).toBe(true);
    expect(threads[0]?.scope).toEqual(ChatScope.threadInTeam(JUNO.id));
    expect(threads[0]?.messages.map(({ body }) => body.value)).toEqual([
      'What is still open?',
    ]);
  });

  it('hands on the files and the time zone, and has the agent answer', async () => {
    const { start, threads, takenIn } = starting();

    await start();

    expect(threads[0]?.messages[0]?.attachments).toEqual([LOG]);
    expect(threads[0]?.timeZone).toBe('Europe/Luxembourg');
    expect(threads[0]?.currentRunId).toEqual(RUN);
    expect(takenIn).toHaveBeenCalledExactlyOnceWith(JUNO.workspaceId, [LOG]);
  });

  it('starts another one each time', async () => {
    const { start, threads } = starting();

    await start();
    await start();

    expect(threads).toHaveLength(2);
  });

  it('refuses one who is not on the team, and an agent that is gone', async () => {
    await expect(starting({ member: false }).start()).rejects.toThrow(
      'not found',
    );
    await expect(starting({ gone: true }).start()).rejects.toThrow('not found');
  });
});
