import type { RecordRecallCommand } from '@memory/application/commands/record-recall.command';
import type { StandingMemoriesPort } from '@memory/application/ports/standing-memories.port';
import type { RecordMemoryUses } from '@memory/application/services/record-memory-uses.service';
import type { RunnerMemoryLoader } from '@memory/application/services/runner-memory-loader.service';
import {
  recallableBy,
  recordsRecall,
} from '@memory/domain/services/recall-policy';
import { MemoryRevisionId } from '@memory/domain/value-objects/memory-revision-id.vo';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';

export class RecordRecallHandler implements CommandHandlerPort<
  RecordRecallCommand,
  void
> {
  constructor(
    private readonly loader: RunnerMemoryLoader,
    private readonly standing: StandingMemoriesPort,
    private readonly recording: RecordMemoryUses,
  ) {}

  async execute(command: RecordRecallCommand): Promise<void> {
    try {
      const run = await this.loader.recalling(
        RunId.of(command.runId),
        RunnerId.of(command.runnerId),
      );

      if (!recordsRecall(run)) {
        return;
      }

      const recalled = (
        await this.standing.withRevisions(
          command.revisions.map((each) => MemoryRevisionId.of(each)),
        )
      ).filter((each) => recallableBy(each, run));

      await this.recording.recorded(run, 'recalled', recalled);
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
