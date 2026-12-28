import type { RecordHistoryCheckCommand } from '@maintenance/application/commands/record-history-check.command';
import type { CheckedRuns } from '@maintenance/application/services/checked-runs.service';
import { PatternVersionConflictError } from '@maintenance/domain/exceptions/pattern-version-conflict.error';
import { UnknownPatternError } from '@maintenance/domain/exceptions/unknown-pattern.error';
import type { PatternRepository } from '@maintenance/domain/repositories/pattern.repository';
import { CorrectionId } from '@maintenance/domain/value-objects/correction-id.vo';
import {
  type CheckTally,
  HistoryCheck,
} from '@maintenance/domain/value-objects/history-check';
import type { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';
import { onTheLatest } from '@shared-kernel/application/services/on-the-latest';

export class RecordHistoryCheckHandler implements CommandHandlerPort<
  RecordHistoryCheckCommand,
  CheckTally
> {
  constructor(
    private readonly runs: CheckedRuns,
    private readonly patterns: PatternRepository,
    private readonly clock: ClockPort,
  ) {}

  async execute(command: RecordHistoryCheckCommand): Promise<CheckTally> {
    try {
      const { pattern, replayedAsOf } = await this.runs.held(
        command.runId,
        command.runnerId,
      );
      const check = HistoryCheck.of({
        command: command.command,
        at: this.clock.now(),
        results: command.results.map((each) => ({
          correctionId: CorrectionId.of(each.correctionId),
          outcome: each.outcome,
          paths: each.paths,
          pathsOmitted: each.pathsOmitted,
        })),
        commits: command.commits,
      });

      if (replayedAsOf) {
        pattern.assertReplayCheck(check, replayedAsOf);
      } else {
        await onTheLatest(
          (error) => error instanceof PatternVersionConflictError,
          () => this.checked(pattern.id, check),
        );
      }

      return check.tally;
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }

  private async checked(id: PatternId, check: HistoryCheck): Promise<void> {
    const pattern = await this.patterns.find(id);

    if (!pattern) {
      throw new UnknownPatternError(id.value);
    }

    await this.patterns.save(pattern.checked(check));
  }
}
