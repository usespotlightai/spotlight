import type {
  MemoryReviewDto,
  ProposedMemoryDto,
} from '@memory/application/dto/memory-review.dto';
import type { PeoplePort } from '@memory/application/ports/people.port';
import type { WorkPort } from '@memory/application/ports/work.port';
import type {
  DraftingTeam,
  MemoryDrafts,
} from '@memory/application/services/memory-drafts.service';
import { lookUpOnce } from '@memory/application/services/people-lookup';
import { provenanceNotes } from '@memory/application/services/provenance-notes';
import type { MemoryProposalSet } from '@memory/domain/aggregates/memory-proposal-set.aggregate';
import type { MemoryProposal } from '@memory/domain/entities/memory-proposal.entity';
import { firstOf } from '@shared-kernel/domain/item-at';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

export class MemoryReviews {
  constructor(
    private readonly work: WorkPort,
    private readonly people: PeoplePort,
    private readonly drafts: MemoryDrafts,
  ) {}

  async of(set: MemoryProposalSet, runId: RunId): Promise<MemoryReviewDto> {
    return {
      taskId: set.taskId.value,
      runId: runId.value,
      memories: await this.proposals(
        set,
        set.proposals.filter((each) => each.provenance.runId.equals(runId)),
        runId,
      ),
      failures: set.failures.map((each) => ({
        repository: each.repository.value,
        reason: each.reason,
        at: each.at.toISOString(),
      })),
    };
  }

  async proposals(
    set: MemoryProposalSet,
    proposals: readonly MemoryProposal[],
    runId: RunId,
  ): Promise<ProposedMemoryDto[]> {
    const first = firstOf(proposals);

    if (!first) {
      return [];
    }

    const [steps, notes, harness, team] = await Promise.all([
      this.work.reasoning(runId),
      this.work.notesOf(set.taskId),
      this.work.harnessOf(runId),
      this.drafts.teamOf(first.scope.teamId),
    ]);
    const person = lookUpOnce(this.people);

    return Promise.all(
      proposals.map(async (proposal) => {
        const { stage, written } = proposal;
        const pullRequest = written
          ? set.pullRequests.all.find((each) =>
              each.url.equals(written.pullRequest),
            )
          : undefined;
        const drafting: DraftingTeam =
          proposal.scope.teamId.value === first.scope.teamId.value
            ? team
            : await this.drafts.teamOf(proposal.scope.teamId);

        return {
          id: proposal.id.value,
          body: proposal.body.value,
          state: proposal.state,
          scope: proposal.scope.level,
          repository: proposal.scope.repository?.value ?? null,
          paths: proposal.scope.paths.map((each) => each.value),
          forgets: proposal.forgets && {
            key: proposal.forgets.key.value,
            reason: proposal.forgets.reason,
          },
          draft: this.drafts.draftOf(proposal, drafting),
          pullRequest: pullRequest
            ? {
                url: pullRequest.url.value,
                state:
                  pullRequest.state === 'closing' ? 'open' : pullRequest.state,
                held: pullRequest.held,
              }
            : null,
          acceptedBy: proposal.acceptance
            ? await person(proposal.acceptance.by)
            : null,
          closedBy:
            stage.kind === 'closed' && stage.by ? await person(stage.by) : null,
          settledAt: proposal.settledAt?.toISOString() ?? null,
          harness,
          steps: (steps ?? []).filter((each) =>
            proposal.provenance.steps.includes(each.index),
          ),
          notes: await provenanceNotes(
            notes ?? [],
            proposal.provenance.notes,
            person,
          ),
        };
      }),
    );
  }
}
