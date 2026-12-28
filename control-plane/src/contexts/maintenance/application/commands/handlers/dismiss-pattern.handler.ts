import type { DismissPatternCommand } from '@maintenance/application/commands/dismiss-pattern.command';
import type { WorkPort } from '@maintenance/application/ports/work.port';
import type { TeamPatterns } from '@maintenance/application/services/team-patterns.service';
import { PatternVersionConflictError } from '@maintenance/domain/exceptions/pattern-version-conflict.error';
import type { PatternRepository } from '@maintenance/domain/repositories/pattern.repository';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { onTheLatest } from '@shared-kernel/application/services/on-the-latest';

const dismissedTaskNoteOf = (reason: string | null): string =>
  reason !== null
    ? `A person dismissed the pattern this task fixes: ${reason}`
    : 'A person dismissed the pattern this task fixes.';

export class DismissPatternHandler implements CommandHandlerPort<
  DismissPatternCommand,
  void
> {
  constructor(
    private readonly seen: TeamPatterns,
    private readonly patterns: PatternRepository,
    private readonly work: WorkPort,
    private readonly clock: ClockPort,
    private readonly transaction: TransactionPort,
  ) {}

  async execute(command: DismissPatternCommand): Promise<void> {
    try {
      // Spotlight writes it too, as when a correction joins it: that is no reason to refuse the person.
      await onTheLatest(
        (error) => error instanceof PatternVersionConflictError,
        () => this.dismissed(command),
      );
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }

  private async dismissed(command: DismissPatternCommand): Promise<void> {
    const { viewer, pattern } = await this.seen.toChange(command, 'dismiss');
    const dismissed = pattern.dismissed(
      viewer.by,
      this.clock.now(),
      command.reason,
    );

    await this.transaction.inTransaction(async () => {
      await this.patterns.save(dismissed);

      if (pattern.fixedIn) {
        await this.work.note(
          pattern.fixedIn,
          dismissedTaskNoteOf(dismissed.dismissal?.reason ?? null),
        );
      }
    });
  }
}
