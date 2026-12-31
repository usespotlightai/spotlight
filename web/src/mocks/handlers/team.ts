import { delay, type RequestHandler } from 'msw';

import { CHAT_RUNS_SHOWN_FIRST } from '@/hooks/api/useChatJournal';
import type {
  ChatResponseDto,
  ChatSummaryResponseDto,
  ChatTargetStationResponseDto,
  DecideChatApprovalRequestDto,
  MemoryResponseDto,
  ProposedMemoryResponseDto,
  RememberRequestDto,
  SendChatMessageRequestDto,
  StartChatRequestDto,
  DismissProposalRequestDto,
} from '@/lib/api';
import { nonEmpty } from '@/lib/non-empty';
import { api, json, noContent, notFound, problem } from '@/mocks/http';
import { nextId } from '@/mocks/ids';
import { pageOf, wholeList } from '@/mocks/paging';
import { searchHolds } from '@/mocks/search';
import { taskOfRun, world } from '@/mocks/world';
import { agentStore } from '@/mocks/world/agents';
import { SAM } from '@/mocks/world/people';
import {
  type ChatRecord,
  chatTurn,
  journalRunsOf,
  messageBy,
  STEPS_UNLOADED_CHAT,
  teamChats,
  turnEndsAt,
} from '@/mocks/world/team-chats';
import { teamMemories, teamMemorySets } from '@/mocks/world/team-memories';
import { newTask, seenAgain } from '@/mocks/world/work';

const TITLE_LENGTH = 60;

const now = (): string => new Date().toISOString();

const listed = (
  memories: readonly MemoryResponseDto[],
  query: URLSearchParams,
): MemoryResponseDto[] => {
  const line = query.get('line');
  const station = query.get('station');
  const repository = query.get('repository');

  return memories
    .filter((memory) => {
      const [first, second] = memory.key.split('/');
      const lineKey = memory.scope === 'team' ? null : first;
      const stationKey = memory.scope === 'station' ? second : null;

      return (
        (!nonEmpty(line) || lineKey === line) &&
        (!nonEmpty(station) || stationKey === station) &&
        (!nonEmpty(repository) || memory.repository === repository)
      );
    })
    .sort((a, b) => b.stoodFrom.localeCompare(a.stoodFrom));
};

const memoryHandlers = [
  api.get('/teams/:teamId/memory-sets', ({ params }) => {
    const teamId = String(params.teamId);

    return teamMemories()[teamId] ? json(teamMemorySets()(teamId)) : notFound();
  }),

  api.get('/teams/:teamId/memories', ({ params, request }) => {
    const memories = teamMemories()[String(params.teamId)];
    if (!memories) {
      return notFound();
    }

    const query = new URL(request.url).searchParams;

    return json(
      listed(memories, query).filter((memory) =>
        searchHolds(request, memory.content),
      ),
    );
  }),

  api.post<Partial<RememberRequestDto>>(
    '/runs/:runId/memories',
    async ({ params, request }) => {
      const runId = String(params.runId);
      const taskId = taskOfRun(runId);
      const run = world().runs[taskId ?? '']?.find((each) => each.id === runId);
      if (!run) {
        return notFound();
      }

      const input = await request.json();
      const body = input.body?.trim() ?? '';
      if (body === '') {
        return problem(422, 'Sorry, a memory needs a body.');
      }

      const id = nextId('memory');
      const remembered: ProposedMemoryResponseDto = {
        id,
        body,
        state: 'proposed',
        scope: input.scope ?? 'line',
        repository: null,
        paths: input.paths ?? [],
        forgets: null,
        draft: {
          key: id,
          folder: null,
          file: null,
          text: `${body}\n`,
          hcl: '',
          writable: false,
        },
        pullRequest: null,
        acceptedBy: null,
        closedBy: null,
        settledAt: null,
        ending: null,
        harness: run.harness,
        steps: [
          {
            index: 0,
            kind: 'remember',
            text: `spotlight remember --body "${body}"`,
          },
        ],
        notes: [],
        restsOn: 'run',
        replaces: null,
        alike: [],
      };

      return json(remembered, 201);
    },
  ),
];

export const chatsOf = (teamId: string): ChatRecord[] => {
  const chats = teamChats();
  chats[teamId] ??= [];
  return chats[teamId];
};

const chatIn = (teamId: string, chatId: unknown): ChatRecord | undefined =>
  teamChats()[teamId]?.find((each) => each.chat.id === chatId);

export const summaryOfChat = ({
  runId: _runId,
  runPurpose: _runPurpose,
  messages: _messages,
  ...summary
}: ChatResponseDto): ChatSummaryResponseDto => summary;

const targetStationOf = (
  teamId: string,
  stationId: string,
): ChatTargetStationResponseDto | null => {
  for (const line of world().lines[teamId] ?? []) {
    const station = line.stations.find((each) => each.id === stationId);
    if (station) {
      return {
        lineId: line.id,
        lineKey: line.key,
        lineName: line.name,
        stationId: station.id,
        stationKey: station.key,
        stationName: station.name,
      };
    }
  }

  return null;
};

const tracesOf = (teamId: string, taskIds: readonly string[]) =>
  (world().tasks[teamId] ?? [])
    .filter((task) => taskIds.includes(task.id))
    .map((task) => ({ taskId: task.id, title: task.title }));

const titleOf = (
  body: string,
  targetStation: ChatTargetStationResponseDto | null,
  traces: readonly { title: string }[],
): string => {
  const firstLine = body.trim().split('\n')[0]?.trim() ?? '';
  if (firstLine) {
    return firstLine.length > TITLE_LENGTH
      ? `${firstLine.slice(0, TITLE_LENGTH - 1).trimEnd()}…`
      : firstLine;
  }
  if (targetStation) {
    return `Improve ${targetStation.stationName}`;
  }

  return traces[0]?.title ?? 'New chat';
};

const runsAtStation = (stationId: string): number =>
  Object.values(world().runs)
    .flatMap((runs) => runs ?? [])
    .filter((run) => run.station?.id === stationId).length;

const answerTo = (
  body: string,
  targetStation: ChatTargetStationResponseDto | null,
): string => {
  if (targetStation) {
    const runs = runsAtStation(targetStation.stationId);
    return `I read the last ${runs} ${runs === 1 ? 'run' : 'runs'} at ${targetStation.stationName} on ${targetStation.lineName}. The clearest pattern is work sent back from review for size: the agent keeps going after the change is done. Telling it to stop and open the pull request once the checks pass would have saved two of those round trips.`;
  }
  if (!body.trim()) {
    return 'I read what you shared. Tell me what you would like to change, and I will propose tasks for it.';
  }

  return 'Here is how I would break this down: first find where it happens in the code, then fix the cause rather than the symptom, then add a check so it cannot come back quietly. Say the word and I will propose those as tasks.';
};

export const answered = (
  record: ChatRecord,
  sentAt: string,
  body: string,
): void => {
  const runId = `run_${record.chat.id}_${record.journals.length + 1}`;
  const journal = chatTurn(runId, sentAt, [
    { kind: 'thought', text: 'Reading what the team already has on this.' },
    {
      kind: 'tool',
      tool: 'bash',
      text: `spotlight recall "${body.trim().slice(0, 40)}"`,
    },
    { kind: 'message', text: answerTo(body, record.chat.targetStation) },
  ]);
  record.journals.push(journal);
  record.chat.messages = record.chat.messages.map((message) =>
    message.kind === 'message' && message.takenUpBy === null
      ? { ...message, takenUpBy: runId }
      : message,
  );
  record.chat.updatedAt = turnEndsAt(journal);
  record.chat.progress = null;
  record.chat.waitingForYou = true;
  record.chat.runId = null;
};

// The first agent of a team also has the chats from before it had any.
const isWith = (
  teamId: string,
  request: Request,
  chat: ChatSummaryResponseDto,
): boolean => {
  const agent = new URL(request.url).searchParams.get('agent');
  const first = agentStore().agents.find((each) => each.teamId === teamId);

  return (
    agent === null ||
    chat.agentId === agent ||
    (chat.agentId === null && first?.id === agent)
  );
};

const chatsPage = (teamId: string, request: Request) =>
  pageOf(
    (teamChats()[teamId] ?? [])
      .map((each) => summaryOfChat(each.chat))
      .filter(
        (chat) => chat.scope === 'private' && isWith(teamId, request, chat),
      )
      .filter((chat) => searchHolds(request, chat.title))
      .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt)),
    request,
    (chat) => chat.id,
  );

const chatHandlers = [
  api.get('/teams/:teamId/chats', ({ params, request }) =>
    json(chatsPage(String(params.teamId), request)),
  ),

  api.get('/teams/:teamId/chats/changes', ({ params, request }) =>
    json(wholeList(chatsPage(String(params.teamId), request))),
  ),

  api.post<StartChatRequestDto>(
    '/teams/:teamId/chats',
    async ({ params, request }) => {
      const teamId = String(params.teamId);
      if (!Object.hasOwn(world().lines, teamId)) {
        return notFound();
      }

      const input = await request.json();
      const targetStation = nonEmpty(input.targetStation)
        ? targetStationOf(teamId, input.targetStation)
        : null;
      if (nonEmpty(input.targetStation) && !targetStation) {
        return problem(422, 'Sorry, the team has no such station.');
      }
      if (!input.harness) {
        return problem(422, 'A chat needs a harness.');
      }

      const traces = tracesOf(teamId, input.traces ?? []);
      const at = now();
      const record: ChatRecord = {
        chat: {
          id: nextId('chat'),
          title: titleOf(input.body, targetStation, traces),
          harness: input.harness,
          model: input.model ?? null,
          effort: input.effort ?? null,
          repositories: [...new Set(input.repositories ?? [])],
          targetStation,
          createdAt: at,
          updatedAt: at,
          progress: null,
          waiting: null,
          waitingForYou: false,
          scope: 'private',
          agentId: input.agentId ?? null,
          startedFrom: null,
          unread: false,
          runId: null,
          runPurpose: 'answering',
          messages: [messageBy(SAM, 0, input.body, at, traces)],
        },
        journals: [],
      };
      answered(record, at, input.body);
      chatsOf(teamId).push(record);

      return json(record.chat, 201);
    },
  ),

  api.get('/teams/:teamId/chats/:chatId', ({ params }) => {
    const record = chatIn(String(params.teamId), params.chatId);
    return record ? json(record.chat) : notFound();
  }),

  api.get('/teams/:teamId/chats/:chatId/journal', ({ params }) => {
    const record = chatIn(String(params.teamId), params.chatId);
    return record ? json(journalRunsOf(record.journals)) : notFound();
  }),

  api.get('/teams/:teamId/chats/:chatId/journal/:runId', async ({ params }) => {
    const record = chatIn(String(params.teamId), params.chatId);

    if (
      record?.chat.id === STEPS_UNLOADED_CHAT &&
      !record.journals
        .slice(-CHAT_RUNS_SHOWN_FIRST)
        .some((journal) => journal.runId === params.runId)
    ) {
      await delay('infinite');
    }

    return record
      ? json(
          record.journals.filter((journal) => journal.runId === params.runId),
        )
      : notFound();
  }),

  api.post<SendChatMessageRequestDto>(
    '/teams/:teamId/chats/:chatId/messages',
    async ({ params, request }) => {
      const record = chatIn(String(params.teamId), params.chatId);
      if (!record) {
        return notFound();
      }

      const { body, model, effort } = await request.json();
      const at = now();
      record.chat.messages.push(
        messageBy(SAM, record.chat.messages.length, body, at),
      );
      record.chat.model = model ?? record.chat.model;
      record.chat.effort = effort ?? record.chat.effort;
      answered(record, at, body);

      return noContent();
    },
  ),

  api.post<DecideChatApprovalRequestDto>(
    '/teams/:teamId/chats/:chatId/approvals/:position/decision',
    async ({ params, request }) => {
      const record = chatIn(String(params.teamId), params.chatId);
      const approval = record?.chat.messages.find(
        (each) => each.position === Number(params.position),
      )?.approval;
      if (!approval) {
        return notFound();
      }
      if (approval.status !== 'pending') {
        return problem(409, 'Somebody already decided this.');
      }

      const { approve } = await request.json();
      approval.status = approve ? 'approved' : 'dismissed';
      approval.decidedBy = SAM;

      return noContent();
    },
  ),

  api.post(
    '/teams/:teamId/chats/:chatId/proposals/:position/acceptance',
    ({ params }) => {
      const teamId = String(params.teamId);
      const record = chatIn(teamId, params.chatId);
      const proposal = record?.chat.messages.find(
        (each) => each.position === Number(params.position),
      )?.proposal;
      if (!proposal) {
        return notFound();
      }
      if (proposal.state !== 'open') {
        return problem(409, 'Sorry, that proposal was already decided.');
      }

      const taskId = nextId('task');
      world().tasks[teamId] = [
        ...(world().tasks[teamId] ?? []),
        newTask({
          id: taskId,
          stationId: proposal.stationId,
          title: proposal.title,
          description: proposal.description,
        }),
      ];
      seenAgain(teamId, taskId);
      proposal.state = 'created';
      proposal.taskId = taskId;
      record.chat.waitingForYou = false;

      return noContent();
    },
  ),

  api.post<DismissProposalRequestDto>(
    '/teams/:teamId/chats/:chatId/proposals/:position/dismissal',
    async ({ params, request }) => {
      const record = chatIn(String(params.teamId), params.chatId);
      const proposal = record?.chat.messages.find(
        (each) => each.position === Number(params.position),
      )?.proposal;
      if (!proposal) {
        return notFound();
      }
      if (proposal.state !== 'open') {
        return problem(409, 'Sorry, that proposal was already decided.');
      }

      const { because } = await request.json();
      proposal.state = 'dismissed';
      proposal.dismissedBecause = nonEmpty(because) ? because : null;

      return noContent();
    },
  ),

  api.delete(
    '/teams/:teamId/chats/:chatId/proposals/:position/dismissal',
    ({ params }) => {
      const record = chatIn(String(params.teamId), params.chatId);
      const proposal = record?.chat.messages.find(
        (each) => each.position === Number(params.position),
      )?.proposal;
      if (!proposal) {
        return notFound();
      }
      if (proposal.state !== 'dismissed' && proposal.state !== 'replaced') {
        return problem(
          409,
          'Sorry, only a dismissed proposal can be restored.',
        );
      }

      proposal.state = 'open';
      proposal.replacedBy = null;
      proposal.dismissedBecause = null;

      return noContent();
    },
  ),

  api.post('/teams/:teamId/chats/:chatId/stop', ({ params }) => {
    const record = chatIn(String(params.teamId), params.chatId);
    if (!record) {
      return notFound();
    }

    record.chat.progress = null;
    record.chat.runId = null;

    return noContent();
  }),
];

export const teamHandlers: RequestHandler[] = [
  ...memoryHandlers,
  ...chatHandlers,
];
