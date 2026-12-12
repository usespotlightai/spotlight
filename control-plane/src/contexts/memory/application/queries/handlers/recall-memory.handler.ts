import type { MemoryDto } from '@memory/application/dto/memory.dto';
import type { RecallMemoryQuery } from '@memory/application/queries/recall-memory.query';
import type { ApplicableMemories } from '@memory/application/services/applicable-memories.service';
import type { MemoryViews } from '@memory/application/services/memory-views.service';
import type { PlannedMemoryReader } from '@memory/application/services/planned-memory-reader.service';
import type { RunnerMemoryLoader } from '@memory/application/services/runner-memory-loader.service';
import { UnknownMemoryError } from '@memory/domain/exceptions/unknown-memory.error';
import { recallableBy } from '@memory/domain/services/recall-policy';
import { MemoryKey } from '@memory/domain/value-objects/memory-key.vo';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { QueryHandlerPort } from '@shared-kernel/application/ports/query-handler.port';
import { firstOf } from '@shared-kernel/domain/item-at';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';

export class RecallMemoryHandler implements QueryHandlerPort<
  RecallMemoryQuery,
  MemoryDto
> {
  constructor(
    private readonly loader: RunnerMemoryLoader,
    private readonly applicable: ApplicableMemories,
    private readonly views: MemoryViews,
    private readonly planned: PlannedMemoryReader,
  ) {}

  async execute(query: RecallMemoryQuery): Promise<MemoryDto> {
    try {
      const key = MemoryKey.parse(query.key);
      const run = await this.loader.recalling(
        RunId.of(query.runId),
        RunnerId.of(query.runnerId),
      );
      const memory = firstOf(
        await this.applicable.withKeys(
          run.teamId,
          [key],
          run.asOf,
          await this.planned.ofRun(run),
        ),
      );

      if (!memory || !recallableBy(memory, run)) {
        throw new UnknownMemoryError(key.value);
      }

      const view = firstOf(await this.views.of([memory]));

      if (!view) {
        throw new UnknownMemoryError(key.value);
      }

      return view;
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
