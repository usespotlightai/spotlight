import { Inject, Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import {
  UNIQUE_VIOLATION,
  violates,
} from '@platform/persistence/drizzle/violations';
import {
  DOMAIN_EVENT_DISPATCHER,
  type DomainEventDispatcher,
} from '@shared-kernel/application/ports/domain-event-dispatcher.port';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { firstOf } from '@shared-kernel/domain/item-at';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { Effort } from '@shared-kernel/domain/value-objects/effort.vo';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { HarnessModel } from '@shared-kernel/domain/value-objects/harness-model.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { LineKey } from '@shared-kernel/domain/value-objects/line-key.vo';
import { LineName } from '@shared-kernel/domain/value-objects/line-name.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { StationKey } from '@shared-kernel/domain/value-objects/station-key.vo';
import { StationName } from '@shared-kernel/domain/value-objects/station-name.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { Chat } from '@work/domain/aggregates/chat.aggregate';
import { ChatMessage } from '@work/domain/entities/chat-message.entity';
import { TaskProposal } from '@work/domain/entities/task-proposal.entity';
import { ChatMarkTakenError } from '@work/domain/exceptions/chat-mark-taken.error';
import { ChatVersionConflictError } from '@work/domain/exceptions/chat-version-conflict.error';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import { Attachment } from '@work/domain/value-objects/attachment.vo';
import { Branch } from '@work/domain/value-objects/branch.vo';
import { ChatId } from '@work/domain/value-objects/chat-id.vo';
import { ChatMark } from '@work/domain/value-objects/chat-mark.vo';
import { ChatMessageBody } from '@work/domain/value-objects/chat-message-body.vo';
import { ChatPullRequest } from '@work/domain/value-objects/chat-pull-request.vo';
import { ChatRenewal } from '@work/domain/value-objects/chat-renewal.vo';
import { ChatScope } from '@work/domain/value-objects/chat-scope.vo';
import { ChatTitle } from '@work/domain/value-objects/chat-title.vo';
import { ChatWakeUp } from '@work/domain/value-objects/chat-wake-up.vo';
import type { CorrelationKeys } from '@work/domain/value-objects/correlation-keys.vo';
import { HarnessSession } from '@work/domain/value-objects/harness-session.vo';
import { Mark } from '@work/domain/value-objects/mark.vo';
import { MessagePosition } from '@work/domain/value-objects/message-position.vo';
import { ProposalPlacement } from '@work/domain/value-objects/proposal-placement.vo';
import { ProposalPosition } from '@work/domain/value-objects/proposal-position.vo';
import {
  LARGE_SESSION,
  SessionSize,
} from '@work/domain/value-objects/session-size.vo';
import { SkippedLook } from '@work/domain/value-objects/skipped-look.vo';
import { TargetStation } from '@work/domain/value-objects/target-station.vo';
import { TaskDescription } from '@work/domain/value-objects/task-description.vo';
import { TaskEnding } from '@work/domain/value-objects/task-ending.vo';
import { TaskQuestion } from '@work/domain/value-objects/task-question.vo';
import { TaskTitle } from '@work/domain/value-objects/task-title.vo';
import { TraceReference } from '@work/domain/value-objects/trace-reference.vo';
import { claimAttachments } from '@work/infrastructure/persistence/drizzle/attachment-claims';
import { ApprovalMapper } from '@work/infrastructure/persistence/drizzle/mappers/approval.mapper';
import { proposalStageOf } from '@work/infrastructure/persistence/drizzle/mappers/task-proposal-stage.mapper';
import {
  chat,
  chatAttachment,
  chatMark,
  chatMessage,
  type ProposalRow,
  type WakeUpRow,
} from '@work/infrastructure/persistence/drizzle/schemas/chat.schema';
import {
  and,
  asc,
  eq,
  gt,
  gte,
  inArray,
  isNotNull,
  isNull,
  lte,
  or,
} from 'drizzle-orm';

type Row = typeof chat.$inferSelect;
type MessageRow = typeof chatMessage.$inferSelect;
type AttachmentRow = typeof chatAttachment.$inferSelect;
type MarkRow = typeof chatMark.$inferSelect;

const toProposal = (
  row: ProposalRow | null,
  position: MessagePosition,
): TaskProposal | null =>
  row
    ? TaskProposal.rehydrate({
        position: ProposalPosition.of(position.value),
        placement: ProposalPlacement.of({
          lineId: LineId.of(row.lineId),
          stationId: StationId.of(row.stationId),
        }),
        title: TaskTitle.of(row.title),
        description: nonEmpty(row.description)
          ? TaskDescription.of(row.description)
          : null,
        base: nonEmpty(row.base) ? Branch.of(row.base) : null,
        stage: proposalStageOf({
          position: ProposalPosition.of(position.value),
          state: row.state,
          taskId: row.taskId,
          decidedAt: nonEmpty(row.decidedAt) ? new Date(row.decidedAt) : null,
          replacedBy:
            typeof row.replacedBy === 'number' ? row.replacedBy : null,
          dismissedBecause: row.dismissedBecause ?? null,
        }),
        blockedBy: (row.blockedBy ?? []).map((each) =>
          ProposalPosition.of(each),
        ),
        blockedByTasks: (row.blockedByTasks ?? []).map((each) =>
          TaskId.of(each),
        ),
        fromOutside: row.fromOutside ?? null,
      })
    : null;

const fromProposal = (proposal: TaskProposal | null): ProposalRow | null =>
  proposal
    ? {
        lineId: proposal.placement.lineId.value,
        stationId: proposal.placement.stationId.value,
        title: proposal.title.value,
        description: proposal.description?.value ?? null,
        base: proposal.base?.value ?? null,
        state: proposal.state,
        taskId: proposal.taskId?.value ?? null,
        decidedAt: proposal.decidedAt?.toISOString() ?? null,
        blockedBy: proposal.blockedBy.map((each) => each.value),
        blockedByTasks: proposal.blockedByTasks.map((each) => each.value),
        replacedBy: proposal.replacedBy?.value ?? null,
        dismissedBecause: proposal.dismissedBecause?.value ?? null,
        fromOutside: proposal.fromOutside,
      }
    : null;

const wakeUpRowOf = (wakeUp: ChatWakeUp | null): WakeUpRow | null =>
  wakeUp && {
    reference: wakeUp.reference,
    trust: wakeUp.trust,
    causes: wakeUp.causes,
    quiet: wakeUp.quiet,
    tookTooLong: wakeUp.tookTooLong,
    ...(wakeUp.onlyAnswers && { onlyAnswers: true as const }),
    ...(wakeUp.taskFromOutside && { taskFromOutside: true as const }),
  };

const bodyOf = ({ body, notice }: MessageRow): ChatMessageBody => {
  const words = ChatMessageBody.of(body);

  return notice === null ? words : words.withNotice(notice);
};

const toMessage = (
  row: MessageRow,
  attachments: readonly AttachmentRow[],
): ChatMessage => {
  const position = MessagePosition.of(row.position);

  return ChatMessage.rehydrate({
    position,
    kind: row.kind,
    body: bodyOf(row),
    at: row.at,
    author: nonEmpty(row.authorId) ? UserId.of(row.authorId) : null,
    runId: nonEmpty(row.runId) ? RunId.of(row.runId) : null,
    attachments: attachments
      .filter((each) => each.messagePosition === row.position)
      .sort((a, b) => a.place - b.place)
      .map((each) => Attachment.rehydrate(each)),
    traces: row.traces.map((each) =>
      TraceReference.of({
        taskId: TaskId.of(each.taskId),
        title: TaskTitle.of(each.title),
        teamId: TeamId.of(each.teamId),
      }),
    ),
    proposal: toProposal(row.proposal ?? null, position),
    pullRequest: row.pullRequest
      ? ChatPullRequest.of({
          task: TaskId.of(row.pullRequest.taskId),
          url: PullRequestUrl.of(row.pullRequest.url),
        })
      : null,
    taskEnding: row.taskEnding
      ? TaskEnding.of({
          task: TaskId.of(row.taskEnding.taskId),
          title: TaskTitle.of(row.taskEnding.title),
          state: row.taskEnding.state,
          pullRequests: row.taskEnding.pullRequests.map((each) =>
            PullRequestUrl.of(each),
          ),
          reason: row.taskEnding.reason,
          station: nonEmpty(row.taskEnding.station)
            ? StationName.of(row.taskEnding.station)
            : null,
          by: nonEmpty(row.taskEnding.by) ? UserId.of(row.taskEnding.by) : null,
          fromOutside: row.taskEnding.fromOutside,
        })
      : null,
    wakeUp: row.wakeUp ? ChatWakeUp.of(row.wakeUp) : null,
    renewal: row.renewal
      ? ChatRenewal.of({
          ...row.renewal,
          harness: HarnessId.of(row.renewal.harness),
          kept: row.renewal.kept.map((each) => MessagePosition.of(each)),
        })
      : null,
    skippedLook: row.skippedLook
      ? SkippedLook.of({
          ...row.skippedLook,
          tasks: row.skippedLook.tasks.map((each) => ({
            id: TaskId.of(each.id),
            title: TaskTitle.of(each.title),
          })),
        })
      : null,
    timeZone: row.timeZone,
    fromOutside: row.fromOutside,
    approval: row.approval ? ApprovalMapper.toDomain(row.approval) : null,
    acknowledgedAt: row.acknowledgedAt,
    acknowledgedBy: nonEmpty(row.acknowledgedByRunId)
      ? RunId.of(row.acknowledgedByRunId)
      : null,
  });
};

const questionIn = ({ question }: Row): TaskQuestion | null => {
  if (question === null) {
    return null;
  }

  const read = TaskQuestion.parsed(question);

  if (!read) {
    throw new InconsistentStateError(
      'chat',
      'is for a question that nobody can read',
    );
  }

  return read;
};

const toChat = (
  row: Row,
  messages: readonly MessageRow[],
  attachments: readonly AttachmentRow[],
  marks: readonly MarkRow[],
): Chat =>
  Chat.rehydrate({
    id: ChatId.of(row.id),
    workspaceId: WorkspaceId.of(row.workspaceId),
    teamId: TeamId.of(row.teamId),
    startedBy: nonEmpty(row.startedById) ? UserId.of(row.startedById) : null,
    scope: ChatScope.rehydrate(
      row.scope,
      nonEmpty(row.agentId) ? AgentId.of(row.agentId) : null,
      row.startedFrom === null ? null : MessagePosition.of(row.startedFrom),
      questionIn(row),
      row.startedInTeam,
    ),
    title: ChatTitle.of(row.title),
    harness: nonEmpty(row.harness) ? HarnessId.of(row.harness) : null,
    model: nonEmpty(row.model) ? HarnessModel.of(row.model) : null,
    effort: nonEmpty(row.effort) ? Effort.of(row.effort) : null,
    repositories: row.repositories.flatMap(
      (each) => Repository.parsed(each) ?? [],
    ),
    targetStation: row.targetStation
      ? TargetStation.rehydrate({
          teamId: TeamId.of(row.teamId),
          lineId: LineId.of(row.targetStation.lineId),
          lineKey: LineKey.of(row.targetStation.lineKey),
          lineName: LineName.of(row.targetStation.lineName),
          stationId: StationId.of(row.targetStation.stationId),
          stationKey: StationKey.of(row.targetStation.stationKey),
          stationName: StationName.of(row.targetStation.stationName),
        })
      : null,
    messages: messages.map((each) => toMessage(each, attachments)),
    marks: marks.map((each) =>
      ChatMark.of(
        Mark.of(each.kind, each.value),
        each.finds,
        nonEmpty(each.viaTeamId) ? TeamId.of(each.viaTeamId) : null,
      ),
    ),
    currentRunId: nonEmpty(row.currentRunId)
      ? RunId.of(row.currentRunId)
      : null,
    session: nonEmpty(row.sessionId) ? HarnessSession.of(row.sessionId) : null,
    claimedBy: nonEmpty(row.runnerId) ? RunnerId.of(row.runnerId) : null,
    createdAt: row.createdAt,
    resolvedAt: row.resolvedAt,
    readAt: row.readAt,
    reopenedAt: row.reopenedAt,
    lastWordsAt: row.lastWordsAt,
    // A run assigned before chats kept why they have one answers somebody.
    purpose:
      row.currentRunPurpose ??
      (nonEmpty(row.currentRunId) ? 'answering' : null),
    renewingFor: row.renewingFor,
    sessionSize:
      row.sessionTokens === null
        ? null
        : SessionSize.of(row.sessionTokens, row.sessionWindow),
    lastRunEndedAt: row.lastRunEndedAt,
    missedWakeUp: row.missedWakeUp,
    awaitsTitle: row.awaitsTitle,
    version: row.version,
  });

@Injectable()
export class DrizzleChatRepository implements ChatRepository {
  constructor(
    private readonly context: DrizzleContext,
    @Inject(DOMAIN_EVENT_DISPATCHER)
    private readonly events: DomainEventDispatcher,
  ) {}

  async add(added: Chat): Promise<void> {
    await this.context.inTransaction(async () => {
      await this.inserted(added);
      await this.events.dispatch(added.pullEvents());
    });
  }

  private async inserted(added: Chat): Promise<void> {
    await this.context.db.insert(chat).values({
      id: added.id.value,
      workspaceId: added.workspaceId.value,
      teamId: added.teamId.value,
      startedById: added.startedBy?.value ?? null,
      scope: added.scope.kind,
      agentId: added.scope.agent?.value ?? null,
      startedFrom: added.scope.startedFrom?.value ?? null,
      question: added.scope.question?.reference ?? null,
      startedInTeam: added.scope.startedInTeam,
      title: added.title.value,
      harness: added.harness?.value ?? null,
      model: added.model?.value ?? null,
      effort: added.effort?.value ?? null,
      repositories: added.repositories.map((each) => each.value),
      targetStation: added.targetStation
        ? {
            lineId: added.targetStation.lineId.value,
            lineKey: added.targetStation.lineKey.value,
            lineName: added.targetStation.lineName.value,
            stationId: added.targetStation.stationId.value,
            stationKey: added.targetStation.stationKey.value,
            stationName: added.targetStation.stationName.value,
          }
        : null,
      currentRunId: added.currentRunId?.value ?? null,
      currentRunPurpose: added.purpose,
      renewingFor: added.renewingFor,
      missedWakeUp: added.missedWakeUp,
      awaitsTitle: added.awaitsTitle,
      sessionId: added.session?.value ?? null,
      workingCopyReleasedAt: added.workingCopyRelease.releasedAt,
      runnerId: added.claimedBy?.value ?? null,
      createdAt: added.createdAt,
      resolvedAt: added.resolvedAt,
      readAt: added.readAt,
      reopenedAt: added.reopenedAt,
      lastWordsAt: added.lastWordsAt,
    });

    if (added.marks.length > 0) {
      try {
        await this.context.db.insert(chatMark).values(
          added.marks.map((each) => ({
            workspaceId: added.workspaceId.value,
            chatId: added.id.value,
            kind: each.mark.kind,
            value: each.mark.value,
            finds: each.finds,
            agentId: added.scope.isShared
              ? (added.scope.agent?.value ?? null)
              : null,
            viaTeamId: each.via?.value ?? null,
          })),
        );
      } catch (error) {
        if (
          violates(error, UNIQUE_VIOLATION, 'chat_mark_finding_uidx') ||
          violates(error, UNIQUE_VIOLATION, 'chat_mark_agent_finding_uidx')
        ) {
          throw new ChatMarkTakenError(
            added.marks
              .filter((each) => each.finds)
              .map((each) => `${each.mark.kind}:${each.mark.value}`)
              .join(', '),
          );
        }

        throw error;
      }
    }

    await this.writeMessages(added);
  }

  async save(saved: Chat): Promise<void> {
    await this.context.inTransaction(async () => {
      await this.stored(saved);
      await this.events.dispatch(saved.pullEvents());
    });
  }

  private async stored(saved: Chat): Promise<void> {
    const written = await this.context.db
      .update(chat)
      .set({
        version: saved.version + 1,
        agentId: saved.scope.agent?.value ?? null,
        title: saved.title.value,
        harness: saved.harness?.value ?? null,
        repositories: saved.repositories.map((each) => each.value),
        model: saved.model?.value ?? null,
        effort: saved.effort?.value ?? null,
        currentRunId: saved.currentRunId?.value ?? null,
        currentRunPurpose: saved.purpose,
        renewingFor: saved.renewingFor,
        sessionTokens: saved.sessionSize?.tokens ?? null,
        sessionWindow: saved.sessionSize?.window ?? null,
        lastRunEndedAt: saved.lastRunEndedAt,
        missedWakeUp: saved.missedWakeUp,
        awaitsTitle: saved.awaitsTitle,
        sessionId: saved.session?.value ?? null,
        workingCopyReleasedAt: saved.workingCopyRelease.releasedAt,
        runnerId: saved.claimedBy?.value ?? null,
        resolvedAt: saved.resolvedAt,
        readAt: saved.readAt,
        reopenedAt: saved.reopenedAt,
        lastWordsAt: saved.lastWordsAt,
      })
      .where(and(eq(chat.id, saved.id.value), eq(chat.version, saved.version)))
      .returning({ id: chat.id });

    if (written.length === 0) {
      throw new ChatVersionConflictError(saved.id.value);
    }

    await this.writeMessages(saved);
  }

  async remove(removed: Chat): Promise<void> {
    await this.context.inTransaction(async () => {
      const gone = await this.context.db
        .delete(chat)
        .where(
          and(eq(chat.id, removed.id.value), eq(chat.version, removed.version)),
        )
        .returning({ id: chat.id });

      if (gone.length === 0) {
        throw new ChatVersionConflictError(removed.id.value);
      }

      await this.events.dispatch(removed.pullEvents());
    });
  }

  async ofTeam(teamId: TeamId): Promise<Chat[]> {
    const found = await this.context.db
      .select()
      .from(chat)
      .where(eq(chat.teamId, teamId.value));

    const chats: Chat[] = [];

    for (const each of found) {
      chats.push(await this.whole(each));
    }

    return chats;
  }

  async find(id: ChatId): Promise<Chat | null> {
    const found = firstOf(
      await this.context.db
        .select()
        .from(chat)
        .where(eq(chat.id, id.value))
        .limit(1),
    );

    return found ? this.whole(found) : null;
  }

  findUnchanging(id: ChatId): Promise<Chat | null> {
    return this.locked(id, 'share');
  }

  findToChange(id: ChatId): Promise<Chat | null> {
    return this.locked(id, 'update');
  }

  private async locked(
    id: ChatId,
    how: 'share' | 'update',
  ): Promise<Chat | null> {
    const found = firstOf(
      await this.context.db
        .select()
        .from(chat)
        .where(eq(chat.id, id.value))
        .for(how),
    );

    return found ? this.whole(found) : null;
  }

  async mainOf(agentId: AgentId): Promise<Chat | null> {
    const found = firstOf(
      await this.context.db
        .select()
        .from(chat)
        .where(and(eq(chat.agentId, agentId.value), eq(chat.scope, 'main')))
        .for('update'),
    );

    return found ? this.whole(found) : null;
  }

  async threadFrom(
    agentId: AgentId,
    position: MessagePosition,
  ): Promise<Chat | null> {
    const found = firstOf(
      await this.context.db
        .select()
        .from(chat)
        .where(
          and(
            eq(chat.agentId, agentId.value),
            eq(chat.startedFrom, position.value),
          ),
        )
        .for('update'),
    );

    return found ? this.whole(found) : null;
  }

  async idsOfAgent(agentId: AgentId): Promise<readonly ChatId[]> {
    const found = await this.context.db
      .select({ id: chat.id })
      .from(chat)
      .where(eq(chat.agentId, agentId.value));

    return found.map((each) => ChatId.of(each.id));
  }

  async idsOwedWakeUpBy(agentId: AgentId): Promise<readonly ChatId[]> {
    const found = await this.context.db
      .select({ id: chat.id })
      .from(chat)
      .where(and(eq(chat.agentId, agentId.value), eq(chat.missedWakeUp, true)))
      .orderBy(asc(chat.createdAt), asc(chat.id));

    return found.map((each) => ChatId.of(each.id));
  }

  async quietSince(
    at: Date,
    limit: number,
    after: ChatId | null,
  ): Promise<readonly ChatId[]> {
    const found = await this.context.db
      .select({ id: chat.id })
      .from(chat)
      .where(
        and(
          isNotNull(chat.agentId),
          isNotNull(chat.sessionId),
          isNull(chat.currentRunId),
          // Those are never renewed while they are quiet.
          isNull(chat.question),
          lte(chat.lastRunEndedAt, at),
          gte(chat.sessionTokens, LARGE_SESSION),
          after ? gt(chat.id, after.value) : undefined,
        ),
      )
      .orderBy(asc(chat.id))
      .limit(limit);

    return found.map((each) => ChatId.of(each.id));
  }

  async allByCorrelation(
    workspaceId: WorkspaceId,
    correlationKeys: CorrelationKeys,
  ): Promise<readonly Chat[]> {
    if (correlationKeys.marks.length === 0) {
      return [];
    }

    const marked = this.context.db
      .select({ chatId: chatMark.chatId })
      .from(chatMark)
      .where(
        and(
          eq(chatMark.workspaceId, workspaceId.value),
          eq(chatMark.finds, true),
          or(
            ...correlationKeys.marks.map((mark) =>
              and(eq(chatMark.kind, mark.kind), eq(chatMark.value, mark.value)),
            ),
          ),
        ),
      );
    const found = await this.context.db
      .select()
      .from(chat)
      .where(inArray(chat.id, marked))
      .orderBy(asc(chat.createdAt), asc(chat.id))
      .for('update');

    const chats: Chat[] = [];

    // One after the other, since a transaction has one connection.
    for (const each of found) {
      chats.push(await this.whole(each));
    }

    return chats;
  }

  private async whole(found: Row): Promise<Chat> {
    const messages = await this.context.db
      .select()
      .from(chatMessage)
      .where(eq(chatMessage.chatId, found.id))
      .orderBy(asc(chatMessage.position));
    const attachments = await this.context.db
      .select()
      .from(chatAttachment)
      .where(eq(chatAttachment.chatId, found.id));

    const marks = await this.context.db
      .select()
      .from(chatMark)
      .where(eq(chatMark.chatId, found.id));

    return toChat(found, messages, attachments, marks);
  }

  private async writeMessages(written: Chat): Promise<void> {
    await claimAttachments(
      this.context.db,
      written.workspaceId,
      { chatId: written.id.value },
      written.allAttachments,
    );

    for (const message of written.messages) {
      const position = message.position.value;
      const proposal = fromProposal(message.proposal);
      const approval = message.approval
        ? ApprovalMapper.toRow(message.approval)
        : null;

      await this.context.db
        .insert(chatMessage)
        .values({
          chatId: written.id.value,
          position,
          kind: message.kind,
          body: message.body.words,
          notice: message.body.notice,
          at: message.at,
          authorId: message.author?.value ?? null,
          runId: message.runId?.value ?? null,
          traces: message.traces.map((each) => ({
            taskId: each.taskId.value,
            title: each.title.value,
            teamId: each.teamId.value,
          })),
          proposal,
          timeZone: message.timeZone,
          approval,
          pullRequest: message.pullRequest
            ? {
                taskId: message.pullRequest.task.value,
                url: message.pullRequest.url.value,
              }
            : null,
          taskEnding: message.taskEnding
            ? {
                taskId: message.taskEnding.task.value,
                title: message.taskEnding.title.value,
                state: message.taskEnding.state,
                pullRequests: message.taskEnding.pullRequests.map(
                  (each) => each.value,
                ),
                reason: message.taskEnding.reason,
                station: message.taskEnding.station?.value ?? null,
                by: message.taskEnding.by?.value ?? null,
                ...(message.taskEnding.fromOutside && {
                  fromOutside: true as const,
                }),
              }
            : null,
          wakeUp: wakeUpRowOf(message.wakeUp),
          fromOutside: message.tellsFromOutside,
          renewal: message.renewal
            ? {
                reason: message.renewal.reason,
                summary: message.renewal.summary,
                harness: message.renewal.harness.value,
                kept: message.renewal.kept.map((each) => each.value),
                notebookRevision: message.renewal.notebookRevision,
              }
            : null,
          skippedLook: message.skippedLook
            ? {
                reference: message.skippedLook.reference,
                because: message.skippedLook.because,
                tasks: message.skippedLook.tasks.map((each) => ({
                  id: each.id.value,
                  title: each.title.value,
                })),
              }
            : null,
          acknowledgedAt: message.acknowledgedAt,
          acknowledgedByRunId: message.acknowledgedBy?.value ?? null,
        })
        .onConflictDoUpdate({
          target: [chatMessage.chatId, chatMessage.position],
          set: {
            proposal,
            approval,
            wakeUp: wakeUpRowOf(message.wakeUp),
            acknowledgedAt: message.acknowledgedAt,
            acknowledgedByRunId: message.acknowledgedBy?.value ?? null,
          },
        });

      if (message.attachments.length === 0) {
        continue;
      }

      await this.context.db
        .insert(chatAttachment)
        .values(
          message.attachments.map((each, place) => ({
            id: each.id.value,
            chatId: written.id.value,
            messagePosition: position,
            place,
            name: each.name,
            contentType: each.contentType,
            size: each.size,
          })),
        )
        .onConflictDoNothing({ target: chatAttachment.id });
    }
  }
}
