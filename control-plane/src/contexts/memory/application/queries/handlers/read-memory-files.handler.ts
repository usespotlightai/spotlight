import type { MemoryFileDto } from '@memory/application/dto/memory-file.dto';
import type { WorkPort } from '@memory/application/ports/work.port';
import type { ReadMemoryFilesQuery } from '@memory/application/queries/read-memory-files.query';
import { memoryFilesOf } from '@memory/application/rendering/memory-files';
import type { ApplicableMemories } from '@memory/application/services/applicable-memories.service';
import type { PlannedMemoryReader } from '@memory/application/services/planned-memory-reader.service';
import type { RunnerMemoryLoader } from '@memory/application/services/runner-memory-loader.service';
import { usesMemories } from '@memory/domain/services/run-memory-use';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { QueryHandlerPort } from '@shared-kernel/application/ports/query-handler.port';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';

export class ReadMemoryFilesHandler implements QueryHandlerPort<
  ReadMemoryFilesQuery,
  MemoryFileDto[]
> {
  constructor(
    private readonly loader: RunnerMemoryLoader,
    private readonly applicable: ApplicableMemories,
    private readonly work: WorkPort,
    private readonly planned: PlannedMemoryReader,
  ) {}

  async execute(query: ReadMemoryFilesQuery): Promise<MemoryFileDto[]> {
    try {
      const run = await this.loader.leased(
        RunId.of(query.runId),
        RunnerId.of(query.runnerId),
      );

      if (!usesMemories(run)) {
        return [];
      }

      const [laid, remembered] = await Promise.all([
        this.planned
          .ofRun(run)
          .then((planned) => this.applicable.laidOut(run, run.asOf, planned)),
        this.work.run(run.id),
      ]);

      return memoryFilesOf(laid, run, new Set(remembered?.briefed ?? []));
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
