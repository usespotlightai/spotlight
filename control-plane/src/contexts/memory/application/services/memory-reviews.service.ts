import type {
  AlikeMemoryDto,
  ProposedMemoryDto,
  RunProposalsDto,
} from '@memory/application/dto/memory-review.dto';
import type { PeoplePort } from '@memory/application/ports/people.port';
import type { StandingMemoriesPort } from '@memory/application/ports/standing-memories.port';
import type { WorkPort } from '@memory/application/ports/work.port';
import type { AlikeMemories } from '@memory/application/services/alike-memories.service';
import type { MemoryDrafts } from '@memory/application/services/memory-drafts.service';
import { lookUpOnce } from '@memory/application/services/people-lookup';
import { provenanceNotes } from '@memory/application/services/provenance-notes';
import type { MemoryProposalSet } from '@memory/domain/aggregates/memory-proposal-set.aggregate';
import type {
  MemoryProposal,
  MemoryProposalEnding,
} from '@memory/domain/entities/memory-proposal.entity';
import { firstOf } from '@shared-kernel/domain/item-at';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

export class MemoryReviews {
  constructor(
    private readonly work: WorkPort,
    private readonly people: PeoplePort,
    private readonly drafts: MemoryDrafts,
    private readonly standing: StandingMemoriesPort,
    private readonly alike: Pick<AlikeMemories, 'standingLike'>,
  ) {}

  async of(set: MemoryProposalSet, runId: RunId): Promise<RunProposalsDto> {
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

    const teamIds = [...set.toWrite, ...proposals]
      .map((each) => each.scope.teamId)
      .filter(
        (teamId, at, all) => all.findIndex((one) => one.equals(teamId)) === at,
      );
    const [run, steps, notes, harness, teams] = await Promise.all([
      this.work.run(runId),
      this.work.reasoning(runId),
      this.work.notesOf(set.taskId),
      this.work.harnessOf(runId),
      Promise.all(teamIds.map((teamId) => this.drafts.teamOf(teamId))),
    ]);
    const placements = await this.drafts.placementsOf(set, proposals, teams);
    const person = lookUpOnce(this.people);
    const workedOnATask = Boolean(run?.taskId);

    return Promise.all(
      proposals.map(async (proposal) => {
        const { stage, written } = proposal;
        const fromAnswer = !workedOnATask && proposal.provenance.onlyNotes;
        const pullRequest = written
          ? set.pullRequests.all.find((each) =>
              each.url.equals(written.pullRequest),
            )
          : undefined;
        const drafting =
          teams.find((each) => each.teamId.equals(proposal.scope.teamId)) ??
          (await this.drafts.teamOf(proposal.scope.teamId));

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
          draft: this.drafts.draftOf(
            proposal,
            drafting,
            placements.find((each) => each.proposal.id.equals(proposal.id)),
          ),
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
          ending: await this.endingOf(proposal),
          harness,
          steps: (steps ?? []).filter((each) =>
            proposal.provenance.steps.includes(each.index),
          ),
          notes: await provenanceNotes(
            notes ?? [],
            proposal.provenance.notes,
            person,
          ),
          restsOn: fromAnswer ? 'answer' : 'run',
          alike: fromAnswer ? await this.alikeOf(proposal, set) : [],
        };
      }),
    );
  }

  // A person who decides on what an agent learned also reads what the team already has on it. What the same proposals
  // forget is shown there.
  private async alikeOf(
    proposal: MemoryProposal,
    set: MemoryProposalSet,
  ): Promise<readonly AlikeMemoryDto[]> {
    if (!proposal.undecided || proposal.forgets) {
      return [];
    }

    return (await this.alike.standingLike(proposal))
      .filter(
        ({ key }) =>
          !set.proposals.some(
            (each) =>
              each.pending &&
              each.provenance.runId.equals(proposal.provenance.runId) &&
              each.forgets?.key.equals(key),
          ),
      )
      .map(({ key, body }) => ({ key: key.value, body: body.value }));
  }

  private async endingOf(
    proposal: MemoryProposal,
  ): Promise<MemoryProposalEnding | null> {
    const { forgets, scope, settledAt, teamWasFirst } = proposal;
    const stood =
      teamWasFirst && forgets
        ? await this.standing.withKeys(scope.teamId, [forgets.key], settledAt)
        : [];

    return proposal.endingWhen(stood.length > 0);
  }
}
