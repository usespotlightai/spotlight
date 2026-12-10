import type { MemoryDto } from '@memory/application/dto/memory.dto';
import type { RecallMemoriesQuery } from '@memory/application/queries/recall-memories.query';
import type { ApplicableMemories } from '@memory/application/services/applicable-memories.service';
import type { MemoryViews } from '@memory/application/services/memory-views.service';
import type { PlannedMemoryReader } from '@memory/application/services/planned-memory-reader.service';
import type { RunnerMemoryLoader } from '@memory/application/services/runner-memory-loader.service';
import { MAX_RECALLED } from '@memory/domain/services/recall-policy';
import { RecallWords } from '@memory/domain/value-objects/recall-words.vo';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { QueryHandlerPort } from '@shared-kernel/application/ports/query-handler.port';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';

export class RecallMemoriesHandler implements QueryHandlerPort<
  RecallMemoriesQuery,
  MemoryDto[]
> {
  constructor(
    private readonly loader: RunnerMemoryLoader,
    private readonly applicable: ApplicableMemories,
    private readonly views: MemoryViews,
    private readonly planned: PlannedMemoryReader,
  ) {}

  async execute(query: RecallMemoriesQuery): Promise<MemoryDto[]> {
    try {
      const words = RecallWords.of(query.words);
      const run = await this.loader.recalling(
        RunId.of(query.runId),
        RunnerId.of(query.runnerId),
      );

      return await this.views.of(
        await this.applicable.recalled(
          run.teamId,
          words,
          MAX_RECALLED,
          run.asOf,
          await this.planned.ofRun(run),
        ),
      );
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
