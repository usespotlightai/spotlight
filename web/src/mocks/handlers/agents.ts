import type { RequestHandler } from 'msw';

import { withChange } from '@/lib/agent-settings';
import type {
  AddAgentRequestDto,
  AgentPresenceResponseDto,
  AgentSettingsResponseDto,
  AgentSpendingResponseDto,
  ChangeAgentRequestDto,
  NotebookResponseDto,
  ReplyInThreadRequestDto,
  StartThreadRequestDto,
  RestoreNotebookRequestDto,
  ReviseNotebookRequestDto,
  TeamAgentResponseDto,
} from '@/lib/api';
import { answered, chatsOf, summaryOfChat } from '@/mocks/handlers/team';
import { api, json, noContent, notFound, problem } from '@/mocks/http';
import { nextId } from '@/mocks/ids';
import { pageOf } from '@/mocks/paging';
import {
  agentPages,
  chatWith,
  isListedThread,
  settingsOf,
} from '@/mocks/world/agent-pages';
import { agentStore, teamAgent } from '@/mocks/world/agents';
import { SAM } from '@/mocks/world/people';
import { type ChatRecord, messageBy } from '@/mocks/world/team-chats';
import { partial } from '@/test/partial';

const MOST = 10;

// In US dollars, what must be left under the ceiling for one more start.
const ONE_START = 0.5;

const agentOf = (id: unknown): TeamAgentResponseDto | undefined =>
  agentStore().agents.find((each) => each.id === id);

const mainOf = (agent: TeamAgentResponseDto): ChatRecord => {
  const chats = chatsOf(agent.teamId);
  const known = chats.find(
    ({ chat }) => chat.scope === 'main' && chat.agentId === agent.id,
  );

  if (known) {
    return known;
  }

  const main = chatWith(agent.id, {});
  chats.push(main);
  return main;
};

const presenceOf = (agent: TeamAgentResponseDto): AgentPresenceResponseDto => ({
  agentId: agent.id,
  mainChatId: mainOf(agent).chat.id,
  mood: agent.standing === 'active' ? 'idle' : 'asleep',
  doing: null,
  inThread: null,
  waitsFor: null,
  unread: false,
  ...agentPages().presence[agent.id],
});

const change = (
  agent: TeamAgentResponseDto,
  over: Partial<TeamAgentResponseDto>,
): void => {
  const store = agentStore();
  store.agents = store.agents.map((each) =>
    each.id === agent.id ? { ...each, ...over } : each,
  );
};

const NO_NOTEBOOK: NotebookResponseDto = {
  revision: 0,
  body: '',
  by: null,
  at: null,
};

const notebookOf = (agentId: string): NotebookResponseDto[] =>
  agentPages().notebooks[agentId] ?? [];

const revised = (agentId: string, base: number, body: string) => {
  const revisions = notebookOf(agentId);
  const latest = revisions.at(-1) ?? NO_NOTEBOOK;

  if (latest.revision !== base) {
    return problem(
      409,
      `The notebook has changed. The latest revision is ${latest.revision}. Read it again and add your change.`,
    );
  }

  const next: NotebookResponseDto = {
    revision: base + 1,
    body,
    by: { kind: 'person', id: SAM.id },
    at: new Date().toISOString(),
  };
  agentPages().notebooks[agentId] = [...revisions, next];

  return json(next);
};

const settingsHandlers = [
  api.get('/agents/:agentId', ({ params }) => {
    const agent = agentOf(params.agentId);

    return agent ? json(settingsOf(agent)) : notFound();
  }),

  api.patch<ChangeAgentRequestDto>(
    '/agents/:agentId',
    async ({ params, request }) => {
      const agent = agentOf(params.agentId);

      if (!agent) {
        return notFound();
      }

      const next = withChange(settingsOf(agent), await request.json());
      const { name, role, avatar } = next;
      change(agent, { name, role, avatar });
      agentPages().settings[agent.id] = next;

      return json(next);
    },
  ),

  api.put('/agents/:agentId/pause', ({ params }) => {
    const agent = agentOf(params.agentId);

    if (!agent) {
      return notFound();
    }

    change(agent, { paused: true, standing: 'paused' });
    agentPages().settings[agent.id] = { ...settingsOf(agent), paused: true };

    return noContent();
  }),

  api.delete('/agents/:agentId/pause', ({ params }) => {
    const agent = agentOf(params.agentId);

    if (!agent) {
      return notFound();
    }

    change(agent, { paused: false, standing: 'active' });
    agentPages().settings[agent.id] = { ...settingsOf(agent), paused: false };

    return noContent();
  }),

  api.get('/agents/:agentId/spending', ({ params }) => {
    const agent = agentOf(params.agentId);

    if (!agent) {
      return notFound();
    }

    const { monthlyCeiling: ceiling } = settingsOf(agent);
    const spent = agentPages().spent[agent.id] ?? 0;
    const atCeiling = spent + ONE_START > ceiling;
    const now = new Date();

    return json<AgentSpendingResponseDto>({
      month: now.toISOString().slice(0, 7),
      spent,
      estimated: false,
      ceiling,
      atCeiling,
      resting:
        !atCeiling &&
        spent + ONE_START > Math.min(ceiling * 0.8, ceiling - ONE_START),
      startsAgainAt: new Date(
        Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1),
      ).toISOString(),
    });
  }),

  api.delete('/agents/:agentId', ({ params }) => {
    const store = agentStore();
    store.agents = store.agents.filter((each) => each.id !== params.agentId);

    return noContent();
  }),
];

const notebookHandlers = [
  api.get('/agents/:agentId/notebook', ({ params }) =>
    json(notebookOf(String(params.agentId)).at(-1) ?? NO_NOTEBOOK),
  ),

  api.put<ReviseNotebookRequestDto>(
    '/agents/:agentId/notebook',
    async ({ params, request }) => {
      const { base, body } = await request.json();

      return revised(String(params.agentId), base, body);
    },
  ),

  api.get('/agents/:agentId/notebook/revisions', ({ params }) =>
    json(
      notebookOf(String(params.agentId))
        .map(({ revision, by, at }) => ({ revision, by, at }))
        .reverse(),
    ),
  ),

  api.get('/agents/:agentId/notebook/revisions/:revision', ({ params }) => {
    const found = notebookOf(String(params.agentId)).find(
      (each) => each.revision === Number(params.revision),
    );

    return found ? json(found) : notFound();
  }),

  api.post<RestoreNotebookRequestDto>(
    '/agents/:agentId/notebook/revisions/:revision/restore',
    async ({ params, request }) => {
      const agentId = String(params.agentId);
      const { base } = await request.json();
      const found = notebookOf(agentId).find(
        (each) => each.revision === Number(params.revision),
      );

      return found ? revised(agentId, base, found.body) : notFound();
    },
  ),
];

const routineHandlers = [
  api.get('/agents/:agentId/routines', ({ params }) =>
    json(agentPages().routines[String(params.agentId)] ?? []),
  ),

  api.delete('/agents/:agentId/routines/:routineId', ({ params }) => {
    const { routines } = agentPages();
    const agentId = String(params.agentId);
    routines[agentId] = routines[agentId]?.filter(
      (each) => each.id !== params.routineId,
    );

    return noContent();
  }),

  api.post('/agents/:agentId/routines/:routineId/resume', ({ params }) => {
    const { routines } = agentPages();
    const agentId = String(params.agentId);
    routines[agentId] = routines[agentId]?.map((each) =>
      each.id === params.routineId ? { ...each, state: 'active' } : each,
    );

    return noContent();
  }),
];

const chatHandlers = [
  api.get('/teams/:teamId/chats/main/:agentId', ({ params }) => {
    const agent = agentOf(params.agentId);

    return agent && presenceOf(agent).mainChatId !== null
      ? json(mainOf(agent).chat)
      : notFound();
  }),

  api.get('/teams/:teamId/chats/main/:agentId/threads', ({ params, request }) =>
    json(
      pageOf(
        chatsOf(String(params.teamId))
          .filter(
            ({ chat }) =>
              isListedThread(chat) && chat.agentId === params.agentId,
          )
          .map(({ chat }) => summaryOfChat(chat))
          .toSorted(
            (a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt),
          ),
        request,
        (chat) => chat.id,
      ),
    ),
  ),

  api.post<ReplyInThreadRequestDto>(
    '/teams/:teamId/chats/main/:agentId/threads',
    async ({ params, request }) => {
      const { position, body } = await request.json();
      const chats = chatsOf(String(params.teamId));
      const at = new Date().toISOString();
      const open = chats.find(
        ({ chat }) =>
          chat.agentId === params.agentId && chat.startedFrom === position,
      );
      const thread =
        open ??
        chatWith(String(params.agentId), {
          id: nextId('chat'),
          title: body,
          scope: 'thread',
          startedFrom: position,
          createdAt: at,
        });
      thread.chat.messages.push(
        messageBy(SAM, thread.chat.messages.length, body, at),
      );
      answered(thread, at, body);

      if (!open) {
        chats.push(thread);
      }

      return json(thread.chat, 201);
    },
  ),

  api.post<StartThreadRequestDto>(
    '/teams/:teamId/chats/main/:agentId/threads/new',
    async ({ params, request }) => {
      const { body } = await request.json();
      const at = new Date().toISOString();
      const thread = chatWith(String(params.agentId), {
        id: nextId('chat'),
        title: body,
        scope: 'thread',
        createdAt: at,
      });
      thread.chat.messages.push(messageBy(SAM, 0, body, at));
      answered(thread, at, body);
      chatsOf(String(params.teamId)).push(thread);

      return json(thread.chat, 201);
    },
  ),
];

export const agentHandlers: readonly RequestHandler[] = [
  api.get('/workspaces/:slug/agents', () => json(agentStore().agents)),

  api.get('/workspaces/:slug/agents/presence', () =>
    json(agentStore().agents.map(presenceOf)),
  ),

  api.post<AddAgentRequestDto>(
    '/teams/:teamId/agents',
    async ({ params, request }) => {
      const { name, role = '', avatar } = await request.json();
      const teamId = String(params.teamId);
      const store = agentStore();

      if (
        store.agents.some(
          (each) => each.name.toLowerCase() === name.toLowerCase(),
        )
      ) {
        return problem(
          409,
          `This workspace already has an agent called ${name}. Choose another name.`,
        );
      }

      if (
        store.agents.filter((each) => each.teamId === teamId).length >= MOST
      ) {
        return problem(
          409,
          `A team can have ${MOST} agents. Delete one first.`,
        );
      }

      const agent = teamAgent(name, {
        teamId,
        role,
        ...(avatar && { avatar }),
        createdAt: new Date().toISOString(),
      });
      store.agents = [...store.agents, agent];

      return json(partial<AgentSettingsResponseDto>(agent), 201);
    },
  ),

  ...settingsHandlers,
  ...notebookHandlers,
  ...routineHandlers,
  ...chatHandlers,
];
