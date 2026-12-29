import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { AnswerConversationCommand } from '@work/application/commands/answer-conversation.command';
import type { ProcessedEventsPort } from '@work/application/ports/processed-events.port';
import { ApprovalAnswered } from '@work/application/rendering/approval-answered';
import type { AgentTags } from '@work/application/services/agent-tags.service';
import type { ConversationLoader } from '@work/application/services/conversation-loader.service';
import type { TaskDispatching } from '@work/application/services/dispatch-task.service';
import type { DraftSending } from '@work/application/services/draft-sending.service';
import type { FilesLoader } from '@work/application/services/files-loader.service';
import { handedToRun } from '@work/application/services/handed-to-run';
import { messageKey } from '@work/application/services/message-key';
import { TaskVersionConflictError } from '@work/domain/exceptions/task-version-conflict.error';
import type { TaskRepository } from '@work/domain/repositories/task.repository';
import { DraftGeneration } from '@work/domain/value-objects/draft-generation.vo';
import { NotePosition } from '@work/domain/value-objects/note-position.vo';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { Voice } from '@work/domain/value-objects/voice.vo';

const ATTEMPTS = 3;

export class AnswerConversationHandler implements CommandHandlerPort<
  AnswerConversationCommand,
  void
> {
  constructor(
    private readonly conversations: ConversationLoader,
    private readonly tasks: TaskRepository,
    private readonly dispatch: TaskDispatching,
    private readonly transaction: TransactionPort,
    private readonly clock: ClockPort,
    private readonly files: FilesLoader,
    private readonly drafts: DraftSending,
    private readonly processed: ProcessedEventsPort,
    private readonly tags: AgentTags,
  ) {}

  async execute(command: AnswerConversationCommand): Promise<void> {
    try {
      for (let attempt = 1; ; attempt++) {
        try {
          const answered = await this.transaction.inTransaction(() =>
            this.answer(command),
          );
          await this.drafts.announce(
            answered.taskId,
            answered.next,
            command.body,
          );
          return;
        } catch (error) {
          if (
            !(error instanceof TaskVersionConflictError) ||
            attempt >= ATTEMPTS
          ) {
            throw error;
          }
        }
      }
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }

  private async answer(
    command: AnswerConversationCommand,
  ): Promise<{ taskId: TaskId; next: DraftGeneration | null }> {
    const { item, task, line, viewer } = await this.conversations.putTo(
      command.conversationId,
      command.answeredBy,
    );

    const answeredBy = UserId.of(command.answeredBy);
    const at = this.clock.now();

    if (
      command.messageId !== null &&
      !(await this.processed.markProcessed(
        task.workspaceId,
        messageKey(command.answeredBy, command.messageId),
        at,
      ))
    ) {
      return { taskId: task.id, next: null };
    }

    if (command.after !== null) {
      task.assertNothingNewSince(command.after, answeredBy);
    }

    const attachments = await this.files.handedOver(
      task.workspaceId,
      command.attachments,
    );

    const coAuthors = await this.drafts.coAuthors(
      task.id,
      line.teamId,
      command.coAuthors,
    );
    const sent = DraftGeneration.sentAs(command.draftGeneration);
    const drafted = task.sendDraft(sent);

    const changed = task.changesAt(item.from, command.decision, command.edits);
    const newNote = {
      line,
      body: TaskNoteBody.fromInput(
        ApprovalAnswered.words(command.body, command.decision, changed),
        attachments,
      ),
      at,
      voice: Voice.person(answeredBy, coAuthors),
      attachments,
    };
    const tagged =
      command.decision === null
        ? await this.tags.tagged(drafted, line, newNote, viewer)
        : null;
    const answered =
      tagged ??
      drafted.answerAs(
        viewer,
        item.from,
        newNote,
        command.decision,
        command.edits,
        command.ask === null ? null : NotePosition.of(command.ask),
      );

    await this.tasks.save(await handedToRun(this.dispatch, answered, line));
    await this.files.takenIn(task.workspaceId, attachments);

    return { taskId: task.id, next: sent && answered.draftGeneration };
  }
}
