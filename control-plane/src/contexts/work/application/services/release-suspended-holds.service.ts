import type { SuspendedMembersPort } from '@identity/application/ports/suspended-members.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import type {
  ChatHoldsPort,
  OpenChatHold,
} from '@work/application/ports/chat-holds.port';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import type { LineResuming } from '@work/application/services/line-resuming.service';
import type { TaskRepository } from '@work/domain/repositories/task.repository';

export const RELEASE_SUSPENDED_HOLDS_EVERY_MS = 60_000;

/** Lets go of the tasks that suspended members hold from a chat, because nobody else can. */
export class ReleaseSuspendedHolds {
  constructor(
    private readonly holds: ChatHoldsPort,
    private readonly members: SuspendedMembersPort,
    private readonly tasks: Pick<TaskRepository, 'find' | 'save'>,
    private readonly lines: Pick<LineMapsPort, 'findByStation'>,
    private readonly resuming: Pick<LineResuming, 'released'>,
    private readonly transaction: TransactionPort,
  ) {}

  // The fact can arrive late, so what counts is who is suspended now.
  async of(
    person: Pick<OpenChatHold, 'workspaceId' | 'userId'>,
  ): Promise<void> {
    await this.releaseSuspendedAmong(await this.holds.open(person));
  }

  // Finds the holds that no event tells of, such as those from before Spotlight released them.
  async everywhere(): Promise<void> {
    await this.releaseSuspendedAmong(await this.holds.open(null));
  }

  private async releaseSuspendedAmong(
    open: readonly OpenChatHold[],
  ): Promise<void> {
    const suspended = await this.members.suspendedAmong(open);
    const errors: unknown[] = [];

    for (const hold of open.filter((each) =>
      suspended.some(
        (member) =>
          member.workspaceId.equals(each.workspaceId) &&
          member.userId.equals(each.userId),
      ),
    )) {
      await this.release(hold).catch((error: unknown) => {
        errors.push(error);
      });
    }

    if (errors.length > 0) {
      throw new AggregateError(
        errors,
        `Could not release ${errors.length} tasks that suspended members hold from a chat`,
      );
    }
  }

  private async release({ taskId, userId }: OpenChatHold): Promise<void> {
    await this.transaction.inTransaction(async () => {
      const task = await this.tasks.find(taskId);
      const line = task ? await this.lines.findByStation(task.stationId) : null;

      if (!task || !line) {
        return;
      }

      const released = await this.resuming.released(task, line, userId);

      if (released !== task) {
        await this.tasks.save(released);
      }
    });
  }
}
