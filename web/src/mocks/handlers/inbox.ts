import type { RequestHandler } from 'msw';

import type {
  AnswerInboxItemRequestDto,
  CodeReviewResponseDto,
  DisputeDecisionRequestDto,
  DraftReviewCommentRequestDto,
  EditReviewCommentRequestDto,
  MemoryReviewResponseDto,
  SubmitReviewRequestDto,
} from '@/lib/api';
import { nonEmpty } from '@/lib/non-empty';
import { entryOf } from '@/mocks/entry';
import { attachmentsOf } from '@/mocks/handlers/work';
import { api, json, noContent, notFound, problem } from '@/mocks/http';
import { pageOf, wholeList } from '@/mocks/paging';
import { taskOfRun, teamOfTask, world } from '@/mocks/world';
import {
  type InboxConversation,
  type InboxEntry,
  shown,
  shownConversation,
} from '@/mocks/world/inbox';
import { groupOfItem, listed } from '@/mocks/world/inbox-groups';
import { landingsOf, noDecisions } from '@/mocks/world/inbox-reviews';
import { inboxStore, nextId } from '@/mocks/world/inbox-store';
import {
  historyRunOf,
  isCoreTask,
  pastTaskOf,
  teamOfPastTask,
} from '@/mocks/world/past-work';
import { SAM } from '@/mocks/world/people';
import { journalOfTaskRun, journalRunsOfTask } from '@/mocks/world/run-stories';
import { teamChats } from '@/mocks/world/team-chats';
import {
  actedOnByTheViewer,
  reviewAnswered,
} from '@/mocks/world/waiting-for-you';
import { seenAgain } from '@/mocks/world/work';

type Params = Record<string, string | readonly string[] | undefined>;

const param = (params: Params, name: string): string =>
  decodeURIComponent(String(params[name]));

const now = () => new Date().toISOString();

const isOurs = (params: Params) =>
  param(params, 'slug') === world().workspace.slug;

const itemOf = (id: string): InboxConversation | undefined =>
  inboxStore().entries.find(
    (entry): entry is InboxConversation =>
      entry.kind === 'task' && entry.id === id,
  );

const chatOf = (id: string) =>
  inboxStore().entries.find(
    (entry): entry is Extract<InboxEntry, { kind: 'chat' }> =>
      entry.kind === 'chat' && entry.id === id,
  );

const taskOf = (taskId: string) => {
  const teamId = teamOfTask(taskId);

  return nonEmpty(teamId)
    ? world().tasks[teamId]?.find((task) => task.id === taskId)
    : undefined;
};

const anyTaskOf = (taskId: string) => taskOf(taskId) ?? pastTaskOf(taskId);

const teamOfAnyTask = (taskId: string) =>
  teamOfTask(taskId) ?? teamOfPastTask(taskId);

const journalVisible = (params: Params, taskId: string) =>
  isOurs(params) &&
  ((teamOfAnyTask(taskId) ?? '') !== '' ||
    inboxStore().entries.some(
      (entry) => entry.kind === 'task' && entry.taskId === taskId,
    ));

const taskOfAnyRun = (runId: string) =>
  taskOfRun(runId) ??
  (historyRunOf(runId) && !isCoreTask(historyRunOf(runId)?.taskId ?? '')
    ? historyRunOf(runId)?.taskId
    : undefined);

const resolveMemoryRequests = (about: string) => {
  for (const entry of inboxStore().entries) {
    if (
      entry.kind === 'task' &&
      entry.inboxRequest?.form === 'memories' &&
      entry.inboxRequest.about === about
    ) {
      entry.resolved = true;
      entry.unread = false;
    }
  }
};

const nextPositionIn = (item: InboxConversation): number =>
  Math.max(
    -1,
    ...item.notes.map((note) => note.position),
    ...item.folded.map((visit) => visit.to),
  ) + 1;

const answerReviewOf = (item: InboxConversation) => {
  const task = taskOf(item.taskId);

  reviewAnswered(task, world().runs[item.taskId] ?? [], item.id);

  const teamId = teamOfTask(item.taskId);
  if (nonEmpty(teamId)) {
    seenAgain(teamId, item.taskId);
  }
};

const answer = (item: InboxConversation, reply: AnswerInboxItemRequestDto) => {
  const pending = item.notes.findLast((note) => note.kind === 'asked');
  const deciding = reply.approve !== undefined;

  if (deciding && pending?.approval) {
    pending.approval = {
      ...pending.approval,
      status: reply.approve ? 'approved' : 'dismissed',
      edited: reply.approve && reply.inputs ? reply.inputs : null,
    };
  }

  item.notes.push({
    position: nextPositionIn(item),
    kind: 'answered',
    form: deciding ? 'approval' : 'words',
    voice: 'person',
    station: item.station,
    stationColor: item.stationColor,
    stationPosition: item.stationPosition,
    runId: null,
    body: reply.body,
    attachments: attachmentsOf(reply.attachments),
    at: now(),
    author: SAM,
    agent: null,
    tagged: [],
    agentThread: null,
    coAuthors: [],
    source: null,
    deferredTo: null,
    approval: null,
    failure: null,
    connection: null,
    resumption: null,
    move: null,
    suggestsClosing: false,
  });
  item.askedAt = now();
  item.resolved = true;
  item.unread = false;
  answerReviewOf(item);
};

const notedBySam = (
  item: InboxConversation,
  kind: 'passed' | 'reopened',
  body: string,
) =>
  item.notes.push({
    position: nextPositionIn(item),
    kind,
    form: kind === 'passed' ? 'resolved' : 'words',
    voice: 'person',
    station: item.station,
    stationColor: item.stationColor,
    stationPosition: item.stationPosition,
    runId: null,
    body,
    attachments: [],
    at: now(),
    author: SAM,
    agent: null,
    tagged: [],
    agentThread: null,
    coAuthors: [],
    source: null,
    deferredTo: null,
    approval: null,
    failure: null,
    connection: null,
    resumption: null,
    move: null,
    suggestsClosing: false,
  });

const answeredWithNothingToDecide = (chatId: string): boolean => {
  if (inboxStore().reopenedChats.includes(chatId)) {
    return false;
  }

  const found = Object.values(teamChats())
    .flatMap((chats) => chats ?? [])
    .find((each) => each.chat.id === chatId)?.chat;

  return (
    found !== undefined &&
    found.progress === null &&
    found.messages.length > 0 &&
    found.messages.every(
      (message) =>
        message.kind !== 'opened' &&
        (message.proposal === null ||
          (message.proposal.state !== 'open' &&
            message.proposal.state !== 'accepted')),
    )
  );
};

const resolveConversation = (item: InboxConversation) => {
  notedBySam(item, 'passed', 'Resolved without an answer.');
  actedOnByTheViewer(taskOf(item.taskId));
  item.resolved = true;
  item.standing = 'assignee';
  item.unread = false;
  item.runId = null;
  item.progress = null;
};

const conversationHandlers = [
  api.get('/workspaces/:slug/inbox', ({ params, request }) => {
    if (!isOurs(params)) {
      return notFound();
    }

    const resolved =
      new URL(request.url).searchParams.get('state') === 'resolved';
    const shown = listed(inboxStore().entries, resolved);

    return json(
      resolved
        ? pageOf(shown, request, (entry) => `${entry.kind}:${entry.id}`)
        : { items: shown, next: null },
    );
  }),

  api.get('/workspaces/:slug/inbox/changes', ({ params }) =>
    isOurs(params)
      ? json(
          wholeList({
            items: listed(inboxStore().entries, false).map(
              (entry, place, { length }) => ({
                subject: `${entry.kind}:${entry.id}`,
                at: new Date(length - place).toISOString(),
                entry,
              }),
            ),
            next: null,
          }),
        )
      : notFound(),
  ),

  api.get('/workspaces/:slug/inbox/:itemId', ({ params }) => {
    const group = groupOfItem(inboxStore().entries, param(params, 'itemId'));

    return isOurs(params) && group ? json(group) : notFound();
  }),

  api.get('/workspaces/:slug/inbox/notices/:noticeId', ({ params }) => {
    const notice = inboxStore().entries.find(
      (entry) =>
        entry.kind === 'notice' && entry.id === param(params, 'noticeId'),
    );

    return isOurs(params) && notice ? json(shown(notice)) : notFound();
  }),

  api.post<AnswerInboxItemRequestDto>(
    '/workspaces/:slug/inbox/:itemId/answer',
    async ({ params, request }) => {
      const item = itemOf(param(params, 'itemId'));

      if (!isOurs(params) || !item || item.inboxRequest) {
        return notFound();
      }
      if (item.resolved) {
        return problem(409, 'Sorry, this was already answered.');
      }
      if (!shownConversation(item).answerable) {
        return problem(403, 'Another person is the assignee.');
      }

      const reply = await request.json();
      const asking = item.notes.findLast((note) => note.kind === 'asked');

      if (reply.approve !== undefined && asking?.form !== 'approval') {
        return problem(400, 'Nothing here waits for an approval.');
      }
      if (reply.approve !== undefined && reply.ask === undefined) {
        return problem(400, 'Field ask is required with approve.');
      }
      if (reply.approve !== undefined && reply.ask !== asking?.position) {
        return problem(
          409,
          'The run asked for something newer since. Decide the newer ask.',
        );
      }

      answer(item, reply);

      return noContent();
    },
  ),

  api.post('/workspaces/:slug/inbox/:itemId/read', ({ params }) => {
    const item = itemOf(param(params, 'itemId'));

    if (!isOurs(params) || !item || item.inboxRequest) {
      return notFound();
    }
    item.unread = false;

    return noContent();
  }),

  api.post('/workspaces/:slug/inbox/requests/:requestId/read', ({ params }) => {
    const item = itemOf(param(params, 'requestId'));

    if (!isOurs(params) || !item?.inboxRequest) {
      return notFound();
    }
    item.unread = false;

    return noContent();
  }),

  api.post('/workspaces/:slug/inbox/:itemId/resolve', ({ params }) => {
    const item = itemOf(param(params, 'itemId'));

    if (!isOurs(params) || !item || item.inboxRequest) {
      return notFound();
    }
    if (item.resolved) {
      return problem(409, 'Nothing here waits for an answer.');
    }
    if (item.standing !== 'assignee' && item.standing !== 'team') {
      return problem(403, 'Another person is the assignee.');
    }
    resolveConversation(item);

    return noContent();
  }),

  api.post('/workspaces/:slug/inbox/:itemId/reopen', ({ params }) => {
    const item = itemOf(param(params, 'itemId'));

    if (!isOurs(params) || !item || item.inboxRequest) {
      return notFound();
    }
    if (item.notes[item.notes.length - 1]?.form !== 'resolved') {
      return problem(409, 'Nobody resolved this conversation.');
    }
    if (!shownConversation(item).reopenable) {
      return problem(403, 'Another person is the assignee.');
    }
    notedBySam(item, 'reopened', 'Reopened.');
    item.resolved = false;

    return noContent();
  }),

  api.post(
    '/workspaces/:slug/inbox/requests/:requestId/reopen',
    ({ params }) => {
      const item = itemOf(param(params, 'requestId'));

      if (!isOurs(params) || !item?.inboxRequest) {
        return notFound();
      }
      item.resolved = false;
      item.unread = true;
      item.askedAt = now();

      return noContent();
    },
  ),

  api.post('/workspaces/:slug/inbox/chats/:chatId/read', ({ params }) => {
    const chatId = param(params, 'chatId');
    const chat = chatOf(chatId);
    const known = Object.values(teamChats()).some((chats) =>
      chats?.some((each) => each.chat.id === chatId),
    );

    if (!isOurs(params) || (!chat && !known)) {
      return notFound();
    }
    if (chat) {
      chat.unread = false;
      chat.resolved ||= answeredWithNothingToDecide(chatId);
    }

    return noContent();
  }),

  api.post('/workspaces/:slug/inbox/chats/:chatId/resolve', ({ params }) => {
    const chat = chatOf(param(params, 'chatId'));

    if (!isOurs(params) || !chat) {
      return notFound();
    }
    chat.resolved = true;
    chat.unread = false;
    inboxStore().reopenedChats = inboxStore().reopenedChats.filter(
      (each) => each !== chat.id,
    );

    return noContent();
  }),

  api.post('/workspaces/:slug/inbox/chats/:chatId/reopen', ({ params }) => {
    const chat = chatOf(param(params, 'chatId'));

    if (!isOurs(params) || !chat) {
      return notFound();
    }
    chat.resolved = false;
    inboxStore().reopenedChats.push(chat.id);

    return noContent();
  }),

  api.post('/workspaces/:slug/inbox/notices/:noticeId/reopen', ({ params }) => {
    const notice = inboxStore().entries.find(
      (entry) =>
        entry.kind === 'notice' && entry.id === param(params, 'noticeId'),
    );

    if (!isOurs(params) || !notice) {
      return notFound();
    }
    notice.resolved = false;

    return noContent();
  }),

  api.post(
    '/workspaces/:slug/inbox/requests/:requestId/resolve',
    ({ params }) => {
      const item = itemOf(param(params, 'requestId'));

      if (!isOurs(params) || !item?.inboxRequest) {
        return notFound();
      }
      item.resolved = true;
      item.unread = false;

      return noContent();
    },
  ),

  api.post(
    '/workspaces/:slug/inbox/notices/:noticeId/resolve',
    ({ params }) => {
      const notice = inboxStore().entries.find(
        (entry) =>
          entry.kind === 'notice' && entry.id === param(params, 'noticeId'),
      );

      if (!isOurs(params) || !notice) {
        return notFound();
      }
      notice.resolved = true;
      notice.unread = false;

      return noContent();
    },
  ),

  api.get('/workspaces/:slug/inbox/tasks/:taskId/journal', ({ params }) => {
    const taskId = param(params, 'taskId');

    return journalVisible(params, taskId)
      ? json(journalRunsOfTask(taskId))
      : notFound();
  }),

  api.get(
    '/workspaces/:slug/inbox/tasks/:taskId/journal/:runId',
    ({ params }) => {
      const taskId = param(params, 'taskId');

      return journalVisible(params, taskId)
        ? json(journalOfTaskRun(taskId, param(params, 'runId')))
        : notFound();
    },
  ),
];

const alertHandlers = [
  api.get('/teams/:teamId/insights/alerts/:alertId', ({ params }) => {
    const alert = entryOf(inboxStore().alerts, param(params, 'alertId'));

    return alert !== undefined &&
      teamOfAnyTask(alert.taskId) === param(params, 'teamId')
      ? json(alert)
      : notFound();
  }),
];

const codeReviewOf = (taskId: string): CodeReviewResponseDto | undefined => {
  const store = inboxStore();
  const found = entryOf(store.codeReviews, taskId);

  if (found) {
    return found;
  }

  const task = anyTaskOf(taskId);

  if (!task) {
    return undefined;
  }

  const made: CodeReviewResponseDto = {
    landings: landingsOf(task.pullRequests),
    comments: [],
    reviews: [],
  };
  store.codeReviews[taskId] = made;

  return made;
};

const draftedComment = (
  review: CodeReviewResponseDto,
  drafted: DraftReviewCommentRequestDto,
) => {
  const answering = nonEmpty(drafted.replyTo)
    ? review.comments.find((each) => each.id === drafted.replyTo)
    : undefined;

  return {
    id: nextId('comment'),
    repository: answering?.repository ?? drafted.repository ?? null,
    path: answering?.path ?? drafted.path ?? '',
    side: answering?.side ?? drafted.side ?? 'new',
    line: answering?.line ?? drafted.line ?? null,
    startLine: answering?.startLine ?? drafted.startLine ?? null,
    body: drafted.body,
    authorName: SAM.name,
    authorLogin: null,
    authorImage: SAM.image,
    viewerIsAuthor: true,
    isAgentAuthored: false,
    replyTo: answering?.replyTo ?? answering?.id ?? null,
    state: 'draft' as const,
    failure: null,
    url: null,
    createdAt: now(),
    editedAt: null,
  };
};

const reviewHandlers = [
  api.get('/teams/:teamId/tasks/:taskId/review', ({ params }) => {
    const review = codeReviewOf(param(params, 'taskId'));

    return review ? json(review) : notFound();
  }),

  api.post<DraftReviewCommentRequestDto>(
    '/teams/:teamId/tasks/:taskId/review/comments',
    async ({ params, request }) => {
      const review = codeReviewOf(param(params, 'taskId'));

      if (!review) {
        return notFound();
      }

      const drafted = await request.json();

      if ((drafted.path ?? '') === '' && (drafted.replyTo ?? '') === '') {
        return problem(400, 'A comment needs a file or a comment to answer.');
      }

      const comment = draftedComment(review, drafted);
      review.comments.push(comment);

      return json({ id: comment.id }, 201);
    },
  ),

  api.patch<EditReviewCommentRequestDto>(
    '/teams/:teamId/tasks/:taskId/review/comments/:commentId',
    async ({ params, request }) => {
      const comment = codeReviewOf(param(params, 'taskId'))?.comments.find(
        (each) => each.id === param(params, 'commentId') && each.viewerIsAuthor,
      );

      if (!comment) {
        return notFound();
      }

      const { body } = await request.json();
      comment.body = body;
      comment.editedAt = now();

      return noContent();
    },
  ),

  api.delete(
    '/teams/:teamId/tasks/:taskId/review/comments/:commentId',
    ({ params }) => {
      const review = codeReviewOf(param(params, 'taskId'));
      const commentId = param(params, 'commentId');

      if (
        !review?.comments.some(
          (each) => each.id === commentId && each.viewerIsAuthor,
        )
      ) {
        return notFound();
      }
      review.comments = review.comments.filter((each) => each.id !== commentId);

      return noContent();
    },
  ),

  api.post<SubmitReviewRequestDto>(
    '/teams/:teamId/tasks/:taskId/review',
    async ({ params, request }) => {
      const review = codeReviewOf(param(params, 'taskId'));

      if (!review) {
        return notFound();
      }
      const submitted = await request.json();
      const landsOn = review.landings.find(
        (each) => each.repository === (submitted.repository ?? null),
      )?.pullRequest;
      // Without a pull request, the review waits until the task opens one.
      const state = nonEmpty(landsOn) ? 'posted' : 'sending';
      const id = nextId('review');

      for (const comment of review.comments) {
        if (
          comment.viewerIsAuthor &&
          comment.state === 'draft' &&
          ((submitted.repository ?? '') === '' ||
            comment.repository === null ||
            comment.repository === submitted.repository)
        ) {
          comment.state = state;
          comment.url = nonEmpty(landsOn)
            ? `${landsOn}#discussion_${comment.id}`
            : null;
        }
      }
      review.reviews.push({
        id,
        repository: submitted.repository ?? null,
        authorName: SAM.name,
        viewerIsAuthor: true,
        isAgentAuthored: false,
        verdict: submitted.verdict,
        body: submitted.body ?? '',
        state,
        failure: null,
        submittedAt: now(),
      });

      return json({ id }, 201);
    },
  ),
];

const decisionsOf = (taskId: string) => {
  const store = inboxStore();

  if (!anyTaskOf(taskId)) {
    return undefined;
  }
  store.decisions[taskId] ??= noDecisions();

  return store.decisions[taskId];
};

const decisionHandlers = [
  api.get('/teams/:teamId/tasks/:taskId/decisions', ({ params }) => {
    const decisions = decisionsOf(param(params, 'taskId'));

    return decisions ? json(decisions) : notFound();
  }),

  api.post<DisputeDecisionRequestDto>(
    '/teams/:teamId/tasks/:taskId/decisions/:decisionId/disputes',
    async ({ params, request }) => {
      const decisions = decisionsOf(param(params, 'taskId'));
      const decision = decisions?.decisions.find(
        (each) => each.id === param(params, 'decisionId'),
      );

      if (!decisions || !decision) {
        return notFound();
      }

      const { path, reason } = await request.json();
      decision.disputes.push({
        id: nextId('dispute'),
        path,
        by: SAM.id,
        byName: SAM.name,
        reason,
        at: now(),
      });

      return json(decisions, 201);
    },
  ),
];

const memoryReviewOf = (
  taskId: string,
  runId: string,
): MemoryReviewResponseDto | undefined => {
  const store = inboxStore();
  // The run of an agent's chat has a review, and no task of its own.
  const task =
    runId in store.memoryReviews
      ? store.memoryReviews[runId].taskId
      : taskOfAnyRun(runId);

  if (task !== taskId) {
    return undefined;
  }
  store.memoryReviews[runId] ??= {
    taskId,
    runId,
    memories: [],
    failures: [],
    mayDecide: true,
  };

  return store.memoryReviews[runId];
};

const MEMORIES = '/teams/:teamId/tasks/:taskId/runs/:runId/memories';

const resolvedOnceDecided = (review: MemoryReviewResponseDto) => {
  if (review.memories.every((each) => each.state !== 'proposed')) {
    resolveMemoryRequests(review.runId);
  }
};

const memoryHandlers = [
  api.get(MEMORIES, ({ params }) => {
    const review = memoryReviewOf(
      param(params, 'taskId'),
      param(params, 'runId'),
    );

    return review ? json(review) : notFound();
  }),

  api.post(`${MEMORIES}/:memoryId/accept`, ({ params }) => {
    const review = memoryReviewOf(
      param(params, 'taskId'),
      param(params, 'runId'),
    );
    const memory = review?.memories.find(
      (each) => each.id === param(params, 'memoryId'),
    );

    if (!review || !memory) {
      return notFound();
    }
    if (memory.state !== 'proposed') {
      return problem(409, 'Sorry, that memory was already decided.');
    }
    memory.state = 'accepted';
    memory.acceptedBy = { id: SAM.id, name: SAM.name, image: SAM.image };
    resolvedOnceDecided(review);

    return json(review);
  }),

  api.post(`${MEMORIES}/:memoryId/reject`, ({ params }) => {
    const review = memoryReviewOf(
      param(params, 'taskId'),
      param(params, 'runId'),
    );
    const memory = review?.memories.find(
      (each) => each.id === param(params, 'memoryId'),
    );

    if (!review || !memory) {
      return notFound();
    }
    if (memory.state === 'merged' || memory.state === 'closed') {
      return problem(
        409,
        'Sorry, that memory is no longer waiting for a decision.',
      );
    }
    memory.state = 'closed';
    memory.closedBy = { id: SAM.id, name: SAM.name, image: SAM.image };
    memory.settledAt = now();
    memory.ending = 'dismissed';
    memory.pullRequest = memory.pullRequest && {
      ...memory.pullRequest,
      state: 'closed',
    };
    resolvedOnceDecided(review);

    return json(review);
  }),
];

export const inboxHandlers: RequestHandler[] = [
  ...conversationHandlers,
  ...alertHandlers,
  ...reviewHandlers,
  ...decisionHandlers,
  ...memoryHandlers,
];
