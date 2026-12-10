import type { RunMemoriesDto } from '@memory/application/dto/memory-review.dto';
import type { MemoryUsesPort } from '@memory/application/ports/memory-uses.port';
import type { ReviewsPort } from '@memory/application/ports/reviews.port';
import type { StandingMemoriesPort } from '@memory/application/ports/standing-memories.port';
import type { WorkPort } from '@memory/application/ports/work.port';
import type { ReadRunMemoriesQuery } from '@memory/application/queries/read-run-memories.query';
import type { MemoryAccess } from '@memory/application/services/memory-access.service';
import type { MemoryReviews } from '@memory/application/services/memory-reviews.service';
import type { MemoryViews } from '@memory/application/services/memory-views.service';
import { UnknownRunError } from '@memory/domain/exceptions/unknown-run.error';
import type { MemoryProposalSetRepository } from '@memory/domain/repositories/memory-proposal-set.repository';
import type { TeamAccess } from '@memory/domain/services/team-access';
import { MemoryRevisionId } from '@memory/domain/value-objects/memory-revision-id.vo';
import { LOOKED_UP } from '@memory/domain/value-objects/memory-use';
import type { StandingMemory } from '@memory/domain/value-objects/standing-memory.vo';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { QueryHandlerPort } from '@shared-kernel/application/ports/query-handler.port';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';

export class ReadRunMemoriesHandler implements QueryHandlerPort<
  ReadRunMemoriesQuery,
  RunMemoriesDto
> {
  constructor(
    private readonly access: MemoryAccess,
    private readonly work: WorkPort,
    private readonly standing: StandingMemoriesPort,
    private readonly sets: MemoryProposalSetRepository,
    private readonly uses: MemoryUsesPort,
    private readonly reviews: MemoryReviews,
    private readonly views: MemoryViews,
    private readonly reviewItems: ReviewsPort,
  ) {}

  async execute(query: ReadRunMemoriesQuery): Promise<RunMemoriesDto> {
    try {
      const access = await this.access.forTeam(
        TeamId.of(query.teamId),
        UserId.of(query.viewerId),
      );
      const runId = RunId.of(query.runId);
      const [run, runContext] = await Promise.all([
        this.work.run(runId),
        this.work.contextOfRun(runId),
      ]);

      if (!run || !runContext || !access.sees(runContext)) {
        throw new UnknownRunError(query.runId);
      }

      const recalled = (await this.uses.usedBy(runId, LOOKED_UP)).map(
        (each) => each.value,
      );
      const [briefed, omitted, remembered, proposed] = await Promise.all([
        this.teamMemories(access, run.briefed),
        this.teamMemories(access, run.omitted),
        this.teamMemories(access, recalled),
        run.taskId ? this.proposedIn(run.taskId, runId) : [],
      ]);
      const reviewItemId =
        run.taskId && proposed.length > 0
          ? await this.reviewItems.reviewItemOf(run.taskId, runId)
          : null;

      return {
        briefed: await this.views.of(briefed),
        omitted: await this.views.of(omitted),
        recalled: await this.views.of(remembered),
        proposed,
        reviewItemId,
      };
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }

  private async teamMemories(
    access: TeamAccess,
    ids: readonly string[],
  ): Promise<readonly StandingMemory[]> {
    const unique = [...new Set(ids)];
    const found = await this.standing.withRevisions(
      unique.map((each) => MemoryRevisionId.of(each)),
    );

    return unique.flatMap(
      (id) =>
        found.find(
          (each) => each.revisionId.value === id && access.includes(each),
        ) ?? [],
    );
  }

  private async proposedIn(taskId: TaskId, runId: RunId) {
    const set = await this.sets.forTask(taskId);

    return set ? (await this.reviews.of(set, runId)).memories : [];
  }
}
