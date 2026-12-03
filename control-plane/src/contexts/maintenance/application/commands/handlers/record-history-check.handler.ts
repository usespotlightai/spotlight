import type { RecordHistoryCheckCommand } from '@maintenance/application/commands/record-history-check.command';
import type { CheckedRuns } from '@maintenance/application/services/checked-runs.service';
import type { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import { PatternVersionConflictError } from '@maintenance/domain/exceptions/pattern-version-conflict.error';
import { UnknownPatternError } from '@maintenance/domain/exceptions/unknown-pattern.error';
import type { PatternRepository } from '@maintenance/domain/repositories/pattern.repository';
import { CorrectionId } from '@maintenance/domain/value-objects/correction-id.vo';
import {
  type CheckTally,
  HistoryCheck,
} from '@maintenance/domain/value-objects/history-check';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';

const MAX_SAVE_ATTEMPTS = 3;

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
        await this.savedOnLatest(pattern, check);
      }

      return check.tally;
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }

  private async savedOnLatest(
    pattern: Pattern,
    check: HistoryCheck,
  ): Promise<void> {
    let current = pattern;

    for (let attempt = 1; ; attempt += 1) {
      try {
        await this.patterns.save(current.checked(check));
        return;
      } catch (error) {
        if (
          !(error instanceof PatternVersionConflictError) ||
          attempt >= MAX_SAVE_ATTEMPTS
        ) {
          throw error;
        }
      }

      const latest = await this.patterns.find(current.id);

      if (!latest) {
        throw new UnknownPatternError(current.id.value);
      }

      current = latest;
    }
  }
}
