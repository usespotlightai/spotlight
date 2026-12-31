import {
  PERSON_READER,
  type PersonReaderPort,
  type PersonSummary,
} from '@identity/application/ports/person-reader.port';
import { Inject, Injectable } from '@nestjs/common';
import type { DrizzleDatabase } from '@platform/persistence/drizzle/drizzle.client';
import { DRIZZLE } from '@platform/persistence/drizzle/drizzle.constants';
import {
  olderThan,
  pageOf,
  sortableTime,
} from '@platform/persistence/drizzle/keyset';
import { timeCursorOf } from '@platform/persistence/drizzle/page-cursor';
import { holdsEachWord } from '@platform/persistence/drizzle/word-search';
import {
  RUN_PROGRESS,
  type RunProgressPort,
} from '@runs/application/ports/run-progress.port';
import { mapPage, type Page } from '@shared-kernel/application/dto/page.dto';
import { distinct } from '@shared-kernel/domain/distinct';
import { firstOf } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import type { SearchWords } from '@shared-kernel/domain/value-objects/search-words.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { AgentWaitsForDto } from '@work/application/dto/agent-presence.dto';
import type { PageRequest } from '@work/application/dto/page.dto';
import type {
  ChatAuthorView,
  ChatReaderPort,
  ChatsWithAgent,
  ChatSummary,
  ChatView,
  OwnedChat,
} from '@work/application/ports/chat-reader.port';
import { agentWaitsFor } from '@work/application/read-models/agent-waits-for';
import { chatPullRequestState } from '@work/application/read-models/chat-pull-request-state';
import { inboxSectionOf } from '@work/application/read-models/inbox-section';
import { WRITTEN_BY_A_PERSON } from '@work/domain/entities/chat-message.entity';
import { proposalBlocks } from '@work/domain/entities/task-proposal.entity';
import {
  chatInboxStanding,
  chatProgress,
} from '@work/domain/services/chat-inbox';
import { AgentQuestion } from '@work/domain/value-objects/agent-question';
import { Approval } from '@work/domain/value-objects/approval.vo';
import { ChatId } from '@work/domain/value-objects/chat-id.vo';
import { answersAQuestion } from '@work/domain/value-objects/chat-wake-up.vo';
import { MessagePosition } from '@work/domain/value-objects/message-position.vo';
import { approvalOf } from '@work/infrastructure/persistence/drizzle/readers/approval-view';
import {
  chatInboxFacts,
  chatInboxFactsOf,
  sharedChatNoticeAt,
} from '@work/infrastructure/persistence/drizzle/readers/chat-inbox-state';
import {
  chatOwnershipColumns,
  chatOwnershipOf,
} from '@work/infrastructure/persistence/drizzle/readers/chat-ownership';
import {
  type CurrentRun,
  currentRunsOf,
} from '@work/infrastructure/persistence/drizzle/readers/current-progress';
import { ProposalPlaces } from '@work/infrastructure/persistence/drizzle/readers/proposal-places';
import {
  chat,
  chatAttachment,
  chatMessage,
  chatReading,
} from '@work/infrastructure/persistence/drizzle/schemas/chat.schema';
import { notice } from '@work/infrastructure/persistence/drizzle/schemas/notice.schema';
import {
  task,
  taskHold,
} from '@work/infrastructure/persistence/drizzle/schemas/task.schema';
import {
  and,
  asc,
  desc,
  eq,
  inArray,
  isNotNull,
  exists,
  isNull,
  notExists,
  or,
  type SQL,
  sql,
} from 'drizzle-orm';

type Row = typeof chat.$inferSelect;

type InboxFacts = {
  readonly waiting: boolean;
  readonly lastNoticeAt: Date | null;
};

const authorOf = (person: PersonSummary | undefined): ChatAuthorView | null =>
  person
    ? { id: person.id.value, name: person.name, image: person.image }
    : null;

const summaryOf = (
  row: Row,
  inbox: InboxFacts,
  currentRunOf: (runId: string | null) => CurrentRun,
): ChatSummary => {
  const facts = chatInboxFactsOf({ ...row, ...inbox });
  const current = currentRunOf(row.currentRunId);
  const progress = chatProgress(facts, current.reading);

  return {
    id: row.id,
    title: row.title,
    scope: row.scope,
    agentId: row.agentId,
    startedFrom: row.startedFrom,
    harness: row.harness,
    model: row.model,
    effort: row.effort,
    repositories: row.repositories,
    targetStation: row.targetStation ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    progress,
    waiting: progress === 'queued' ? current.waiting : null,
    waitingForYou:
      inboxSectionOf({ ...chatInboxStanding(facts), following: false }) ===
      'open',
    unread: chatInboxStanding(facts).unread,
  };
};

@Injectable()
export class DrizzleChatReader implements ChatReaderPort {
  constructor(
    @Inject(DRIZZLE) private readonly db: DrizzleDatabase,
    @Inject(PERSON_READER) private readonly people: PersonReaderPort,
    @Inject(RUN_PROGRESS) private readonly progress: RunProgressPort,
  ) {}

  async ownershipOf(chatId: ChatId): Promise<OwnedChat | null> {
    const row = firstOf(
      await this.db
        .select(chatOwnershipColumns)
        .from(chat)
        .where(eq(chat.id, chatId.value))
        .limit(1),
    );

    return row
      ? { ...chatOwnershipOf(row), teamId: TeamId.of(row.teamId) }
      : null;
  }

  async startedBy(
    teamId: TeamId,
    userId: UserId,
    page: PageRequest,
    search: SearchWords | null,
    withAgent: ChatsWithAgent | null = null,
  ): Promise<Page<ChatSummary>> {
    const before = timeCursorOf(page.before);
    const rows = await this.db
      .select({
        chat,
        cursorAt: sortableTime(chat.updatedAt),
        ...chatInboxFacts,
      })
      .from(chat)
      .where(
        and(
          eq(chat.teamId, teamId.value),
          eq(chat.scope, 'private'),
          eq(chat.startedById, userId.value),
          withAgent
            ? or(
                eq(chat.agentId, withAgent.agentId.value),
                withAgent.unnamedToo ? isNull(chat.agentId) : undefined,
              )
            : undefined,
          holdsEachWord(search, [chat.title]),
          before ? olderThan(chat.updatedAt, chat.id, before) : undefined,
        ),
      )
      .orderBy(desc(chat.updatedAt), desc(chat.id))
      .limit(page.limit + 1);

    const currentRunOf = await currentRunsOf(
      this.progress,
      rows.map((row) => row.chat.currentRunId),
    );

    return mapPage(
      pageOf(rows, page.limit, (row) => ({
        key: row.cursorAt,
        id: row.chat.id,
      })),
      (row) => summaryOf(row.chat, row, currentRunOf),
    );
  }

  async startedByAmong(
    teamId: TeamId,
    userId: UserId,
    chatIds: readonly ChatId[],
  ): Promise<ChatSummary[]> {
    if (chatIds.length === 0) {
      return [];
    }

    const rows = await this.db
      .select({ chat, ...chatInboxFacts })
      .from(chat)
      .where(
        and(
          eq(chat.teamId, teamId.value),
          eq(chat.scope, 'private'),
          eq(chat.startedById, userId.value),
          inArray(
            chat.id,
            chatIds.map((each) => each.value),
          ),
        ),
      );
    const currentRunOf = await currentRunsOf(
      this.progress,
      rows.map((row) => row.chat.currentRunId),
    );

    return rows.map((row) => summaryOf(row.chat, row, currentRunOf));
  }

  async mainOf(teamId: TeamId, agentId: AgentId): Promise<ChatId | null> {
    const row = firstOf(
      await this.db
        .select({ id: chat.id })
        .from(chat)
        .where(
          and(
            eq(chat.teamId, teamId.value),
            eq(chat.agentId, agentId.value),
            eq(chat.scope, 'main'),
          ),
        )
        .limit(1),
    );

    return row ? ChatId.of(row.id) : null;
  }

  async questionThreadsOf(
    teamId: TeamId,
    agentId: AgentId,
  ): Promise<readonly ChatId[]> {
    const rows = await this.db
      .select({ id: chat.id })
      .from(chat)
      .where(
        and(
          eq(chat.teamId, teamId.value),
          eq(chat.agentId, agentId.value),
          isNotNull(chat.question),
          notExists(
            this.db
              .select({ one: sql`1` })
              .from(chatMessage)
              .where(
                and(
                  eq(chatMessage.chatId, chat.id),
                  sql`${chatMessage.wakeUp}->>'taskFromOutside' = 'true'`,
                ),
              ),
          ),
        ),
      );

    return rows.map((row) => ChatId.of(row.id));
  }

  async threadsOf(
    teamId: TeamId,
    agentId: AgentId,
    viewer: UserId,
    page: PageRequest,
  ): Promise<Page<ChatSummary>> {
    const before = timeCursorOf(page.before);
    const rows = await this.db
      .select({
        chat,
        cursorAt: sortableTime(chat.updatedAt),
        waiting: chatInboxFacts.waiting,
        lastNoticeAt: sharedChatNoticeAt(viewer, chatInboxFacts.lastNoticeAt),
        readAt: chatReading.readAt,
      })
      .from(chat)
      .leftJoin(
        chatReading,
        and(
          eq(chatReading.chatId, chat.id),
          eq(chatReading.personId, viewer.value),
        ),
      )
      .where(
        and(
          eq(chat.teamId, teamId.value),
          eq(chat.agentId, agentId.value),
          eq(chat.scope, 'thread'),
          // The thread of a question is for its agent, until a person writes there. What waits there for a person is in the
          // inbox.
          or(isNull(chat.question), this.aPersonWrote),
          before ? olderThan(chat.updatedAt, chat.id, before) : undefined,
        ),
      )
      .orderBy(desc(chat.updatedAt), desc(chat.id))
      .limit(page.limit + 1);
    const currentRunOf = await currentRunsOf(
      this.progress,
      rows.map((row) => row.chat.currentRunId),
    );

    return mapPage(
      pageOf(rows, page.limit, (row) => ({
        key: row.cursorAt,
        id: row.chat.id,
      })),
      (row) =>
        summaryOf({ ...row.chat, readAt: row.readAt }, row, currentRunOf),
    );
  }

  private get aPersonWrote(): SQL {
    return exists(
      this.db
        .select({ one: sql`1` })
        .from(chatMessage)
        .where(
          and(
            eq(chatMessage.chatId, chat.id),
            eq(chatMessage.kind, WRITTEN_BY_A_PERSON),
          ),
        ),
    );
  }

  async mainMessage(
    agentId: AgentId,
    position: MessagePosition,
  ): Promise<{ readonly author: string | null; readonly body: string } | null> {
    const found = firstOf(
      await this.db
        .select({ authorId: chatMessage.authorId, body: chatMessage.body })
        .from(chatMessage)
        .innerJoin(chat, eq(chat.id, chatMessage.chatId))
        .where(
          and(
            eq(chat.agentId, agentId.value),
            eq(chat.scope, 'main'),
            eq(chatMessage.position, position.value),
          ),
        )
        .limit(1),
    );

    if (!found) {
      return null;
    }

    const author = nonEmpty(found.authorId) ? UserId.of(found.authorId) : null;
    const people = await this.people.findMany(author ? [author] : []);

    return {
      author: author ? (people.get(author.value)?.name ?? null) : null,
      body: found.body,
    };
  }

  async read(
    teamId: TeamId,
    chatId: ChatId,
    viewer: UserId,
  ): Promise<ChatView | null> {
    const found = firstOf(
      await this.db
        .select({
          chat,
          waiting: chatInboxFacts.waiting,
          lastNoticeAt: sharedChatNoticeAt(viewer, chatInboxFacts.lastNoticeAt),
          readAt: chatReading.readAt,
        })
        .from(chat)
        .leftJoin(
          chatReading,
          and(
            eq(chatReading.chatId, chat.id),
            eq(chatReading.personId, viewer.value),
          ),
        )
        .where(and(eq(chat.id, chatId.value), eq(chat.teamId, teamId.value)))
        .limit(1),
    );

    if (!found) {
      return null;
    }

    const row =
      found.chat.scope === 'private'
        ? found.chat
        : { ...found.chat, readAt: found.readAt };
    const [messages, attachments, currentRunOf] = await Promise.all([
      this.db
        .select()
        .from(chatMessage)
        .where(eq(chatMessage.chatId, row.id))
        .orderBy(asc(chatMessage.position)),
      this.db
        .select()
        .from(chatAttachment)
        .where(eq(chatAttachment.chatId, row.id))
        .orderBy(asc(chatAttachment.place)),
      currentRunsOf(this.progress, [row.currentRunId]),
    ]);

    const asked = await this.askedAbout(
      teamId,
      chatId,
      messages
        .filter(
          (each) =>
            each.proposal?.state === 'open' ||
            (each.approval && Approval.isPending(each.approval.status)),
        )
        .map((each) => MessagePosition.of(each.position)),
    );
    const authors = await this.people.findMany(
      distinct(
        messages.flatMap((each) =>
          [
            ...(asked.get(each.position) ?? []),
            each.authorId,
            each.taskEnding?.by,
            each.approval?.askedOf,
            each.approval?.decidedBy,
          ].flatMap((id) => (nonEmpty(id) ? [UserId.of(id)] : [])),
        ),
      ),
    );
    const tasksOpened = messages.flatMap((each) =>
      each.pullRequest ? [each.pullRequest.taskId] : [],
    );
    // The main chat holds what a thread that stands in for it opened.
    const holder =
      nonEmpty(row.question) && nonEmpty(row.agentId)
        ? await this.mainOf(TeamId.of(row.teamId), AgentId.of(row.agentId))
        : null;
    const [openedTasks, heldForChat] =
      tasksOpened.length > 0
        ? await Promise.all([
            this.db
              .select({
                id: task.id,
                stationId: task.stationId,
                finishedAt: task.finishedAt,
              })
              .from(task)
              .where(inArray(task.id, tasksOpened)),
            this.db
              .select({ taskId: taskHold.taskId })
              .from(taskHold)
              .where(
                and(
                  eq(taskHold.chatId, holder?.value ?? row.id),
                  inArray(taskHold.taskId, tasksOpened),
                  isNull(taskHold.endedAt),
                ),
              ),
          ])
        : [[], []];
    const places = await ProposalPlaces.of(this.db, {
      stationIds: [
        ...messages.flatMap((each) =>
          each.proposal ? [each.proposal.stationId] : [],
        ),
        ...openedTasks.map((each) => each.stationId),
      ],
      blockerIds: messages.flatMap(
        (each) => each.proposal?.blockedByTasks ?? [],
      ),
    });

    // Only the agent reads what it is told on the side.
    const shown = messages.filter(
      (each) => each.kind !== 'noted' && each.kind !== 'decided',
    );

    return {
      ...summaryOf(row, found, currentRunOf),
      runId: row.currentRunId,
      runPurpose: row.currentRunPurpose,
      messages: shown.map((message) => {
        const proposal = message.proposal ?? null;
        const pullRequest = message.pullRequest ?? null;
        const approval = approvalOf(message.approval, authors);
        const opened = pullRequest
          ? openedTasks.find((each) => each.id === pullRequest.taskId)
          : undefined;
        const openedAt = opened ? places.station(opened.stationId) : undefined;

        return {
          position: message.position,
          kind: message.kind,
          body: message.body,
          at: message.at.toISOString(),
          author: authorOf(authors.get(message.authorId ?? '')),
          runId: message.runId,
          takenUpBy: message.acknowledgedByRunId,
          attachments: attachments
            .filter((each) => each.messagePosition === message.position)
            .map((each) => ({
              id: each.id,
              name: each.name,
              contentType: each.contentType,
              size: each.size,
            })),
          traces: message.traces.map(({ taskId, title }) => ({
            taskId,
            title,
          })),
          proposal:
            proposal &&
            places.view(
              {
                ...proposal,
                blockedBy: proposal.blockedBy ?? [],
                blockedByTasks: proposal.blockedByTasks ?? [],
                replacedBy: proposal.replacedBy ?? null,
                dismissedBecause: proposal.dismissedBecause ?? null,
              },
              (position) => {
                const earlier = messages.find(
                  (each) => each.position === position,
                )?.proposal;

                return earlier ? proposalBlocks(earlier.state) : false;
              },
            ),
          pullRequest: pullRequest && {
            taskId: pullRequest.taskId,
            url: pullRequest.url,
            state: chatPullRequestState(
              opened
                ? {
                    finished: opened.finishedAt !== null,
                    heldForChat: heldForChat.some(
                      (each) => each.taskId === opened.id,
                    ),
                  }
                : null,
            ),
            lineName: openedAt?.lineName ?? null,
            stationName: openedAt?.name ?? null,
            stationColor: openedAt?.color ?? null,
            stationPosition: openedAt?.position ?? null,
            stationCount: openedAt
              ? places.stationCount(openedAt.lineId)
              : null,
          },
          taskEnding: message.taskEnding && {
            taskId: message.taskEnding.taskId,
            title: message.taskEnding.title,
            state: message.taskEnding.state,
            pullRequests: message.taskEnding.pullRequests,
            reason: message.taskEnding.reason,
            station: message.taskEnding.station,
            by: authorOf(authors.get(message.taskEnding.by ?? '')),
          },
          wakeUp: message.wakeUp && {
            causes: message.wakeUp.causes.map(({ kind, subject, late }) => ({
              kind,
              subject,
              late,
            })),
            quiet: message.wakeUp.quiet,
            tookTooLong:
              (message.wakeUp.tookTooLong ?? false) &&
              answersAQuestion(message.wakeUp.causes),
          },
          renewal: message.renewal && {
            reason: message.renewal.reason,
            summary: message.renewal.summary,
          },
          skippedLook: message.skippedLook && {
            because: message.skippedLook.because,
            tasks: message.skippedLook.tasks,
          },
          approval: approval && {
            ...approval,
            decidedBy: authorOf(authors.get(message.approval?.decidedBy ?? '')),
            reason: message.approval?.reason ?? null,
          },
          waitsFor: this.waitsFor(asked.get(message.position), authors, viewer),
        };
      }),
    };
  }

  private waitsFor(
    asked: readonly (string | null)[] = [],
    people: ReadonlyMap<string, PersonSummary>,
    viewer: UserId,
  ): AgentWaitsForDto | null {
    return agentWaitsFor(
      asked.map((each) => ({
        of: nonEmpty(each) ? UserId.of(each) : null,
        name: nonEmpty(each) ? (people.get(each)?.name ?? null) : null,
      })),
      viewer,
    );
  }

  // Whom the inbox asks to decide each of them, by position. Who wrote in the chat since does not change that.
  private async askedAbout(
    teamId: TeamId,
    chatId: ChatId,
    positions: readonly MessagePosition[],
  ): Promise<ReadonlyMap<number, readonly (string | null)[]>> {
    if (positions.length === 0) {
      return new Map();
    }

    const bySubject = new Map(
      positions.map((each) => [
        AgentQuestion.toDecide(chatId, each),
        each.value,
      ]),
    );
    const found = await this.db
      .select({ subject: notice.subject, addressee: notice.addresseeId })
      .from(notice)
      .where(
        and(
          eq(notice.teamId, teamId.value),
          eq(notice.form, 'asked'),
          isNull(notice.resolvedAt),
          inArray(notice.subject, [...bySubject.keys()]),
        ),
      );

    const byPosition = new Map<number, (string | null)[]>();

    for (const { subject, addressee } of found) {
      const position = bySubject.get(subject);

      if (position !== undefined) {
        byPosition.set(position, [
          ...(byPosition.get(position) ?? []),
          addressee,
        ]);
      }
    }

    return byPosition;
  }
}
