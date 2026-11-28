import { delay, type RequestHandler } from 'msw';

import type {
  ChatResponseDto,
  ChatSummaryResponseDto,
  ChatTargetStationResponseDto,
  ProposedMemoryResponseDto,
  RememberRequestDto,
  RetireMemoryRequestDto,
  SendChatMessageRequestDto,
  StartChatRequestDto,
  TeamMemoryDetailResponseDto,
  TeamMemoryResponseDto,
  WriteMemoryRequestDto,
} from '@/lib/api';
import { nonEmpty } from '@/lib/non-empty';
import { entryOf } from '@/mocks/entry';
import { api, json, noContent, notFound, problem } from '@/mocks/http';
import { pageOf } from '@/mocks/paging';
import { taskOfRun, world } from '@/mocks/world';
import { memoryUpkeeps } from '@/mocks/world/memory-upkeeps';
import { SAM } from '@/mocks/world/people';
import { SETUP_CI, settingsWorld } from '@/mocks/world/settings';
import {
  type ChatRecord,
  chatTurn,
  journalRunsOf,
  messageBy,
  STEPS_UNLOADED_CHAT,
  teamChats,
  turnEndsAt,
} from '@/mocks/world/team-chats';
import { teamMemories } from '@/mocks/world/team-memories';
import { seenAgain } from '@/mocks/world/work';

const KINDS = [
  'rationale',
  'rejected-approach',
  'failure',
  'environment',
  'preference',
  'correction',
] as const;

const MAX_BODY = 1_000;
const MAX_REASON = 500;
const TITLE_LENGTH = 60;

let idCount = 0;

const nextId = (prefix: string): string => {
  idCount += 1;
  return `${prefix}_${Date.now().toString(36)}${idCount}`;
};

const now = (): string => new Date().toISOString();

const isKind = (raw: unknown): raw is TeamMemoryResponseDto['kind'] =>
  KINDS.some((kind) => kind === raw);

const memoriesOf = (teamId: string): TeamMemoryResponseDto[] | undefined =>
  teamMemories()[teamId];

const linkTo = (
  memories: readonly TeamMemoryResponseDto[],
  id: string | null,
) => {
  const found = memories.find((each) => each.id === id);
  return found
    ? { id: found.id, handle: found.handle, body: found.body }
    : null;
};

const restorable = (memory: TeamMemoryResponseDto): boolean =>
  memory.retirement !== null && !nonEmpty(memory.retirement.supersededBy);

const detailOf = (
  memories: readonly TeamMemoryResponseDto[],
  memory: TeamMemoryResponseDto,
): TeamMemoryDetailResponseDto => ({
  ...memory,
  superseded: linkTo(memories, memory.supersedes),
  successor: linkTo(memories, memory.retirement?.supersededBy ?? null),
  restorable: restorable(memory),
});

const sinceOf = (memory: TeamMemoryResponseDto): number =>
  Date.parse(memory.retirement?.at ?? memory.approvedAt);

const listed = (
  memories: readonly TeamMemoryResponseDto[],
  query: URLSearchParams,
) => {
  const status = query.get('status') ?? '';
  const kind = query.get('kind');
  const lineId = query.get('lineId');
  const stationId = query.get('stationId');
  const repository = query.get('repository');
  const path = query.get('path');

  return memories
    .filter(
      (memory) =>
        memory.status === (status === '' ? 'active' : status) &&
        (!nonEmpty(kind) || memory.kind === kind) &&
        (!nonEmpty(lineId) || memory.lineId === lineId) &&
        (!nonEmpty(stationId) || memory.stationId === stationId) &&
        (!nonEmpty(repository) || memory.repository === repository) &&
        (!nonEmpty(path) || memory.paths.some((each) => each.startsWith(path))),
    )
    .sort((a, b) => sinceOf(b) - sinceOf(a));
};

const nextHandle = (): string => {
  const highest = Object.values(teamMemories())
    .flat()
    .map((memory) => Number(memory.handle.slice(2)))
    .reduce((max, each) => Math.max(max, each), 0);

  return `M-${highest + 1}`;
};

type Placed = Pick<
  TeamMemoryResponseDto,
  'kind' | 'body' | 'scope' | 'lineId' | 'stationId' | 'repository' | 'paths'
>;

const placedFrom = (
  teamId: string,
  writing: Partial<WriteMemoryRequestDto>,
): Placed | string => {
  const body = writing.body?.trim() ?? '';
  if (!isKind(writing.kind)) {
    return 'Sorry, that is not a kind of memory.';
  }
  if (!body || body.length > MAX_BODY) {
    return `A memory needs between 1 and ${MAX_BODY} characters.`;
  }

  const lines = world().lines[teamId] ?? [];
  const lineId = writing.lineId ?? '';
  const line =
    lineId !== '' ? lines.find((each) => each.id === writing.lineId) : null;
  if (lineId !== '' && !line) {
    return 'Sorry, the team has no such line.';
  }
  const stationId = writing.stationId ?? '';
  const station =
    stationId !== ''
      ? line?.stations.find((each) => each.id === writing.stationId)
      : null;
  if (stationId !== '' && !station) {
    return 'Sorry, that line has no such station.';
  }
  const repositories = new Set(
    lines.flatMap((each) =>
      each.repositories.map((repository) => repository.fullName),
    ),
  );
  const repository = writing.repository ?? '';
  if (repository !== '' && !repositories.has(repository)) {
    return 'Sorry, the team has no such repository.';
  }

  return {
    kind: writing.kind,
    body,
    scope: station ? 'station' : line ? 'line' : 'team',
    lineId: line?.id ?? null,
    stationId: station?.id ?? null,
    repository: repository === '' ? null : repository,
    paths: repository === '' ? [] : (writing.paths ?? []),
  };
};

const writtenBySam = (placed: Placed): TeamMemoryResponseDto => ({
  id: nextId('memory'),
  handle: nextHandle(),
  source: 'person',
  status: 'active',
  approvedBy: SAM,
  approvedAt: now(),
  supersedes: null,
  retirement: null,
  provenance: null,
  runs: 0,
  ...placed,
});

const memoryHandlers = [
  api.get('/teams/:teamId/memories', ({ params, request }) => {
    const memories = memoriesOf(String(params.teamId));
    if (!memories) {
      return notFound();
    }

    const query = new URL(request.url).searchParams;
    const status = query.get('status');
    const kind = query.get('kind');
    if (
      (nonEmpty(status) && status !== 'active' && status !== 'retired') ||
      (nonEmpty(kind) && !isKind(kind))
    ) {
      return problem(422, 'Sorry, no memory has that status or kind.');
    }

    return json(listed(memories, query));
  }),

  api.get('/teams/:teamId/memories/:memoryId', ({ params }) => {
    const memories = memoriesOf(String(params.teamId)) ?? [];
    const memory = memories.find((each) => each.id === params.memoryId);

    return memory ? json(detailOf(memories, memory)) : notFound();
  }),

  api.post<WriteMemoryRequestDto>(
    '/teams/:teamId/memories',
    async ({ params, request }) => {
      const teamId = String(params.teamId);
      const memories = memoriesOf(teamId);
      if (!memories) {
        return notFound();
      }

      const placed = placedFrom(teamId, await request.json());
      if (typeof placed === 'string') {
        return problem(422, placed);
      }

      const written = writtenBySam(placed);
      memories.push(written);

      return json(detailOf(memories, written), 201);
    },
  ),

  api.post<WriteMemoryRequestDto>(
    '/teams/:teamId/memories/:memoryId/edit',
    async ({ params, request }) => {
      const teamId = String(params.teamId);
      const memories = memoriesOf(teamId) ?? [];
      const old = memories.find((each) => each.id === params.memoryId);
      if (!old) {
        return notFound();
      }
      if (old.retirement) {
        return problem(409, 'Sorry, that memory was already retired.');
      }

      const placed = placedFrom(teamId, await request.json());
      if (typeof placed === 'string') {
        return problem(422, placed);
      }

      const successor: TeamMemoryResponseDto = {
        ...writtenBySam(placed),
        supersedes: old.id,
        provenance: old.provenance,
      };
      old.status = 'retired';
      old.retirement = {
        at: successor.approvedAt,
        by: null,
        reason: null,
        supersededBy: successor.id,
      };
      memories.push(successor);

      return json(detailOf(memories, successor), 201);
    },
  ),

  api.post('/teams/:teamId/memories/:memoryId/restore', ({ params }) => {
    const memories = memoriesOf(String(params.teamId)) ?? [];
    const memory = memories.find((each) => each.id === params.memoryId);
    if (!memory) {
      return notFound();
    }
    if (!restorable(memory)) {
      return problem(409, 'Sorry, that memory cannot be restored.');
    }

    memory.status = 'active';
    memory.retirement = null;

    return json(detailOf(memories, memory));
  }),

  api.post<Partial<RetireMemoryRequestDto>>(
    '/teams/:teamId/memories/:memoryId/retire',
    async ({ params, request }) => {
      const memories = memoriesOf(String(params.teamId)) ?? [];
      const memory = memories.find((each) => each.id === params.memoryId);
      if (!memory) {
        return notFound();
      }
      if (memory.retirement) {
        return problem(409, 'Sorry, that memory was already retired.');
      }

      const { reason } = await request.json();
      const why = reason?.trim() ?? '';
      if (why === '' || why.length > MAX_REASON) {
        return problem(
          422,
          `A reason needs between 1 and ${MAX_REASON} characters.`,
        );
      }

      memory.status = 'retired';
      memory.retirement = {
        at: now(),
        by: SAM,
        reason: why,
        supersededBy: null,
      };

      return json(detailOf(memories, memory));
    },
  ),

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
      if (!isKind(input.kind) || body === '') {
        return problem(
          422,
          'Sorry, that is not a memory the team can approve.',
        );
      }

      const supersedes = nonEmpty(input.supersedes)
        ? (Object.values(teamMemories())
            .flat()
            .find((memory) => memory.handle === input.supersedes)?.id ?? null)
        : null;
      const remembered: ProposedMemoryResponseDto = {
        id: nextId('memory'),
        kind: input.kind,
        body,
        source: 'run',
        state: 'proposed',
        scope: input.scope ?? 'line',
        repository: null,
        paths: input.paths ?? [],
        supersedes,
        retires: null,
        editable: true,
        inactiveMemories: [],
        similarTo: null,
        decision: null,
        harness: run.harness,
        steps: [
          {
            index: 0,
            kind: 'remember',
            text: `spotlight remember --kind ${input.kind} --body "${body}"`,
          },
        ],
        notes: [],
      };

      return json(remembered, 201);
    },
  ),
];

const chatsOf = (teamId: string): ChatRecord[] => {
  const chats = teamChats();
  chats[teamId] ??= [];
  return chats[teamId];
};

const chatIn = (teamId: string, chatId: unknown): ChatRecord | undefined =>
  teamChats()[teamId]?.find((each) => each.chat.id === chatId);

const summaryOfChat = ({
  runId: _runId,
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
    .flat()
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

const answered = (record: ChatRecord, sentAt: string, body: string): void => {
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

const chatHandlers = [
  api.get('/teams/:teamId/chats', ({ params, request }) =>
    json(
      pageOf(
        (teamChats()[String(params.teamId)] ?? [])
          .map((each) => summaryOfChat(each.chat))
          .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt)),
        request,
        (chat) => chat.id,
      ),
    ),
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
      if (input.setup && !settingsWorld().viewerIsAdmin) {
        return problem(
          403,
          'Only a workspace owner or admin can set up configuration as code. The setup creates the OIDC trusts that GitHub Actions signs in with.',
        );
      }
      if (input.setup) {
        settingsWorld().setupCi ??= { ...SETUP_CI };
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
          repositories: [
            ...new Set([
              ...(input.setup ? [input.setup.repository] : []),
              ...(input.repositories ?? []),
            ]),
          ],
          targetStation,
          setup: input.setup ? { ...input.setup, pullRequest: null } : null,
          createdAt: at,
          updatedAt: at,
          progress: null,
          waitingForYou: false,
          runId: null,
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
      record.journals.at(-1)?.runId !== params.runId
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
        {
          id: taskId,
          stationId: proposal.stationId,
          revision: 0,
          title: proposal.title,
          description: proposal.description,
          attachments: [],
          createdAt: now(),
          progress: null,
          awaitingReview: null,
          waitingForYou: false,
          yourMessage: 'message',
          finished: false,
          pullRequests: [],
          createdBy: SAM,
          assignee: null,
          note: null,
          source: null,
          hold: null,
          runNotStarted: null,
          handMoves: [],
          blockedBy: [],
          blocks: [],
          related: [],
          blockable: false,
        },
      ];
      seenAgain(teamId, taskId);
      proposal.state = 'created';
      proposal.taskId = taskId;
      record.chat.waitingForYou = false;

      return noContent();
    },
  ),

  api.post(
    '/teams/:teamId/chats/:chatId/proposals/:position/dismissal',
    ({ params }) => {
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

      proposal.state = 'dismissed';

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

const upkeepHandlers: RequestHandler[] = [
  api.get('/teams/:teamId/memory-upkeep/:upkeepId', ({ params }) => {
    const upkeep = entryOf(memoryUpkeeps(), String(params.upkeepId));

    return upkeep && upkeep.teamId === params.teamId
      ? json(upkeep)
      : notFound();
  }),

  ...(['approve', 'reject'] as const).map((verb) =>
    api.post(
      `/teams/:teamId/memory-upkeep/:upkeepId/proposals/:proposalId/${verb}`,
      async ({ params }) => {
        await delay();
        const upkeep = entryOf(memoryUpkeeps(), String(params.upkeepId));
        const proposal = upkeep?.proposals.find(
          (each) => each.id === params.proposalId,
        );
        if (!upkeep || upkeep.teamId !== params.teamId || !proposal) {
          return notFound();
        }
        if (proposal.state !== 'pending') {
          return problem(
            409,
            'Sorry, someone has already decided this change.',
          );
        }

        proposal.state = verb === 'approve' ? 'approved' : 'rejected';
        proposal.decidedBy = { id: SAM.id, name: SAM.name };
        proposal.decidedAt = now();

        return json(upkeep);
      },
    ),
  ),
];

export const teamHandlers: RequestHandler[] = [
  ...memoryHandlers,
  ...upkeepHandlers,
  ...chatHandlers,
];
