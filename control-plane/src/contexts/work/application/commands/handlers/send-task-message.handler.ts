import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type {
  SendTaskMessageCommand,
  TaskMessageSent,
} from '@work/application/commands/send-task-message.command';
import type { DraftSending } from '@work/application/services/draft-sending.service';
import type { FilesLoader } from '@work/application/services/files-loader.service';
import type { LineLoader } from '@work/application/services/line-loader.service';
import type { MessageSending } from '@work/application/services/message-sending.service';
import { RunAwaitsDecisionError } from '@work/domain/exceptions/run-awaits-decision.error';
import { UnknownTaskError } from '@work/domain/exceptions/unknown-task.error';
import type { TaskRepository } from '@work/domain/repositories/task.repository';

export class SendTaskMessageHandler implements CommandHandlerPort<
  SendTaskMessageCommand,
  TaskMessageSent
> {
  constructor(
    private readonly tasks: TaskRepository,
    private readonly lines: LineLoader,
    private readonly transaction: TransactionPort,
    private readonly files: FilesLoader,
    private readonly drafts: DraftSending,
    private readonly sending: MessageSending,
  ) {}

  async execute(command: SendTaskMessageCommand): Promise<TaskMessageSent> {
    try {
      const unknown = () => new UnknownTaskError(command.taskId);
      const task = await this.tasks.find(TaskId.of(command.taskId));

      if (!task) {
        throw unknown();
      }

      await this.lines.atStation(
        command.teamId,
        task.stationId,
        command.sentBy,
        unknown,
      );

      const attachments = await this.files.handedOver(
        task.workspaceId,
        command.attachments,
      );
      const next = await this.transaction.inTransaction(() =>
        this.sending.send(
          {
            sentBy: command.sentBy,
            body: command.body,
            coAuthors: command.coAuthors,
            draftGeneration: command.draftGeneration,
            messageId: command.messageId,
            after: command.after,
            attachments,
            corrects: command.corrects,
          },
          {
            taskId: task.id,
            runId: null,
            stationId: null,
            seenAt:
              command.seenAt === null ? null : StationId.of(command.seenAt),
            named: command.taskId,
          },
        ),
      );
      await this.drafts.announce(task.id, next, command.body);

      return { kind: 'sent' };
    } catch (error) {
      if (error instanceof RunAwaitsDecisionError) {
        return { kind: 'awaits-decision', runId: error.runId };
      }

      rethrowAsApplicationError(error);
    }
  }
}
