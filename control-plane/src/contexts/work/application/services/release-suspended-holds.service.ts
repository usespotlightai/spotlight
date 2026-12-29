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
    const failed: { readonly hold: OpenChatHold; readonly error: unknown }[] =
      [];

    for (const hold of await this.suspendedAmong(open)) {
      await this.release(hold).catch((error: unknown) => {
        failed.push({ hold, error });
      });
    }

    if (failed.length > 0) {
      throw new AggregateError(
        failed.map((each) => each.error),
        `Could not release tasks that suspended members hold from a chat: ${failed.map((each) => each.hold.taskId.value).join(', ')}`,
      );
    }
  }

  private async suspendedAmong(
    open: readonly OpenChatHold[],
  ): Promise<readonly OpenChatHold[]> {
    const suspended = await this.members.suspendedAmong(open);

    return open.filter((each) =>
      suspended.some(
        (member) =>
          member.workspaceId.equals(each.workspaceId) &&
          member.userId.equals(each.userId),
      ),
    );
  }

  private async release(hold: OpenChatHold): Promise<void> {
    const { taskId, userId } = hold;

    await this.transaction.inTransaction(async () => {
      // Somebody can take the person back while the tasks before this one are released.
      if ((await this.suspendedAmong([hold])).length === 0) {
        return;
      }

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
