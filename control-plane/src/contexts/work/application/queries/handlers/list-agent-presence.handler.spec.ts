import type { TeamAgent } from '@agents/application/ports/agents.port';
import type { WorkspaceAccessPort } from '@identity/application/ports/workspace-access.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { AgentPresence } from '@work/application/ports/agent-presence-reader.port';
import { ListAgentPresenceHandler } from '@work/application/queries/handlers/list-agent-presence.handler';
import { ListAgentPresenceQuery } from '@work/application/queries/list-agent-presence.query';
import { agentsOf } from '@work/application/services/named-agents.fake-spec';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-12-27T09:00:00.000Z');
const JUNO = partial<TeamAgent>({
  id: AgentId.of('agent_juno'),
  teamId: TeamId.of('team_1'),
  standing: 'active',
});

const presenceFor = async (
  over: Partial<AgentPresence>,
  team: { sees?: boolean; actsOn?: boolean; joined?: boolean } = {},
) =>
  new ListAgentPresenceHandler(
    partial<WorkspaceAccessPort>({
      teamAccessIn: async () => ({
        workspaceId: WorkspaceId.of('ws_1'),
        isAdmin: false,
        teams: [
          partial({
            teamId: TeamId.of('team_1'),
            sees: true,
            actsOn: true,
            joined: true,
            actors: [],
            ...team,
          }),
        ],
      }),
    }),
    agentsOf([JUNO]),
    {
      of: async () =>
        new Map([
          [
            'agent_juno',
            {
              mainChatId: 'chat_main',
              unread: true,
              atWork: [],
              asks: [],
              failedAt: null,
              mergedAt: null,
              ...over,
            },
          ],
        ]),
    },
    { now: () => NOW, sleep: async () => {} },
  ).execute(new ListAgentPresenceQuery('acme', 'user_ada'));

describe('ListAgentPresenceHandler', () => {
  it('says that it waits for the person who reads it before anyone else', async () => {
    expect(
      await presenceFor({
        asks: [
          { of: null, name: null },
          { of: UserId.of('user_bea'), name: 'Bea' },
          { of: UserId.of('user_ada'), name: 'Ada' },
        ],
      }),
    ).toMatchObject([
      { mood: 'waiting', waitsFor: { kind: 'you', name: null } },
    ]);
  });

  it('names another person, and else says the team', async () => {
    expect(
      await presenceFor({
        asks: [{ of: UserId.of('user_bea'), name: 'Bea' }],
      }),
    ).toMatchObject([{ waitsFor: { kind: 'person', name: 'Bea' } }]);
    expect(
      await presenceFor({ asks: [{ of: null, name: null }] }),
    ).toMatchObject([{ waitsFor: { kind: 'team', name: null } }]);
  });

  it('tells an admin outside the team only the mood', async () => {
    expect(
      await presenceFor(
        {
          atWork: [
            { progress: 'in-progress', about: 'Fix the login', thread: null },
          ],
        },
        { joined: false },
      ),
    ).toEqual([
      {
        agentId: 'agent_juno',
        mainChatId: null,
        mood: 'working',
        doing: null,
        inThread: null,
        waitsFor: null,
        unread: false,
      },
    ]);
  });

  it('says what it does only of a run that a runner has', async () => {
    const queued = {
      progress: 'queued',
      about: 'Fix the login',
      thread: null,
    } as const;
    const runs = {
      progress: 'in-progress',
      about: 'Read the builds',
      thread: null,
    } as const;

    expect(await presenceFor({ atWork: [queued] })).toMatchObject([
      { mood: 'queued', doing: null },
    ]);
    expect(await presenceFor({ atWork: [queued, runs] })).toMatchObject([
      { mood: 'working', doing: 'Read the builds' },
    ]);
  });

  it('says whose thread it works in, and what it does in the team chat first', async () => {
    const thread = (of: string | null, name: string | null) =>
      ({
        progress: 'in-progress',
        about: null,
        thread: { of: of === null ? null : UserId.of(of), name },
      }) as const;
    const inThread = async (...atWork: AgentPresence['atWork']) =>
      (await presenceFor({ atWork }))?.map((each) => each.inThread);

    expect(await inThread(thread('user_ada', 'Ada'))).toEqual([
      { kind: 'you', name: null },
    ]);
    expect(await inThread(thread('user_bea', 'Bea'))).toEqual([
      { kind: 'person', name: 'Bea' },
    ]);
    expect(await inThread(thread(null, null))).toEqual([
      { kind: 'team', name: null },
    ]);
    expect(
      await inThread(thread('user_bea', 'Bea'), {
        progress: 'in-progress',
        about: 'Read the builds',
        thread: null,
      }),
    ).toEqual([null]);
  });

  it('leaves out the teams that the person does not see', async () => {
    expect(
      await presenceFor({}, { sees: false, actsOn: false, joined: false }),
    ).toEqual([]);
  });
});
