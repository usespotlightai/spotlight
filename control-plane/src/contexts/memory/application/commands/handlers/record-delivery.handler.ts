import type { RecordDeliveryCommand } from '@memory/application/commands/record-delivery.command';
import type { StandingMemoriesPort } from '@memory/application/ports/standing-memories.port';
import type { RecordMemoryUses } from '@memory/application/services/record-memory-uses.service';
import type { RunnerMemoryLoader } from '@memory/application/services/runner-memory-loader.service';
import { InvalidMemoryError } from '@memory/domain/exceptions/invalid-memory.error';
import {
  recallableBy,
  recordsRecall,
} from '@memory/domain/services/recall-policy';
import { MemoryKey } from '@memory/domain/value-objects/memory-key.vo';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';

const MAX_RECORDED_AT_ONCE = 50;

export class RecordDeliveryHandler implements CommandHandlerPort<
  RecordDeliveryCommand,
  void
> {
  constructor(
    private readonly loader: RunnerMemoryLoader,
    private readonly standing: StandingMemoriesPort,
    private readonly recording: RecordMemoryUses,
  ) {}

  async execute(command: RecordDeliveryCommand): Promise<void> {
    try {
      if (command.keys.length > MAX_RECORDED_AT_ONCE) {
        throw new InvalidMemoryError(
          `records at most ${MAX_RECORDED_AT_ONCE} shown memories at a time`,
        );
      }

      const keys = command.keys.map((each) => MemoryKey.parse(each));
      const run = await this.loader.recalling(
        RunId.of(command.runId),
        RunnerId.of(command.runnerId),
      );

      if (!recordsRecall(run)) {
        return;
      }

      const delivered = (
        await this.standing.withKeys(run.teamId, keys, run.asOf)
      ).filter((each) => recallableBy(each, run));

      await this.recording.recorded(run, 'delivered', delivered);
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
