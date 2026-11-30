import type {
  OwnedMemory,
  ProposedRetirement,
  RetirementProposalOutcome,
  RetirementProposalsPort,
  RetirementReview,
} from '@memory/application/ports/retirement-proposals.port';
import { MemoryUpkeep } from '@memory/domain/aggregates/memory-upkeep.aggregate';
import type {
  LatestRetirement,
  MemoryUpkeepRepository,
} from '@memory/domain/repositories/memory-upkeep.repository';
import type { MemoryRepository } from '@memory/domain/repositories/memory.repository';
import { HeldBack } from '@memory/domain/services/held-back';
import {
  OUTCOME_FINDING,
  outcomeRetirementOf,
  type RetirementRefusal,
} from '@memory/domain/services/outcome-retirement';
import { MemoryId } from '@memory/domain/value-objects/memory-id.vo';
import { MemoryUpkeepId } from '@memory/domain/value-objects/memory-upkeep-id.vo';
import { UpkeepProposalId } from '@memory/domain/value-objects/upkeep-proposal-id.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { IdGeneratorPort } from '@shared-kernel/application/ports/id-generator.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { firstOf } from '@shared-kernel/domain/item-at';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

const REFUSALS: Readonly<Record<RetirementRefusal, string>> = {
  unknown: 'the memory is no longer one of the team’s memories',
  retired: 'the memory is already retired',
  'under-review': 'a change to this memory already waits for the team',
  dismissed:
    'the team kept this memory against the same finding in the last 90 days',
};

const reviewOf = (latest: LatestRetirement): RetirementReview => {
  if (latest.state !== 'rejected') {
    return { state: latest.state };
  }

  if (!latest.decision) {
    throw new InconsistentStateError(
      'memory upkeep proposal',
      'is rejected without a decision',
    );
  }

  return {
    state: 'rejected',
    decidedAt: latest.decision.at,
    decidedBy: latest.decision.by.value,
    heldUntil: HeldBack.heldUntil(latest.decision.at),
  };
};

export class RetirementProposals implements RetirementProposalsPort {
  constructor(
    private readonly memories: MemoryRepository,
    private readonly upkeeps: MemoryUpkeepRepository,
    private readonly transaction: TransactionPort,
    private readonly ids: IdGeneratorPort,
    private readonly clock: ClockPort,
  ) {}

  propose(retirement: ProposedRetirement): Promise<RetirementProposalOutcome> {
    const teamId = TeamId.of(retirement.teamId);
    const memoryId = MemoryId.of(retirement.memoryId);

    return this.transaction.inTransaction(async () => {
      const now = this.clock.now();
      const memory = firstOf(await this.memories.findAllLocked([memoryId]));
      const history = await this.upkeeps.historySince(
        teamId,
        HeldBack.lookbackFrom(now),
      );
      const proposal = outcomeRetirementOf({
        id: UpkeepProposalId.of(this.ids.generate()),
        memoryId,
        memory: memory ?? null,
        teamId,
        heldBack: HeldBack.from(history, now),
        reason: retirement.reason,
      });

      if (typeof proposal === 'string') {
        return { outcome: 'refused', reason: REFUSALS[proposal] };
      }

      const upkeep = MemoryUpkeep.proposed({
        id: MemoryUpkeepId.of(this.ids.generate()),
        workspaceId: WorkspaceId.of(retirement.workspaceId),
        teamId,
        proposedAt: now,
        proposal,
      });

      await this.upkeeps.add(upkeep);
      return { outcome: 'proposed', upkeepId: upkeep.id.value };
    });
  }

  async latestReviewsOf(
    teamId: string,
    memoryIds: readonly string[],
  ): Promise<ReadonlyMap<string, RetirementReview>> {
    const latest = await this.upkeeps.latestRetirementsOf(
      TeamId.of(teamId),
      memoryIds.map((each) => MemoryId.of(each)),
      OUTCOME_FINDING,
    );

    return new Map(
      [...latest].map(([memoryId, each]) => [memoryId, reviewOf(each)]),
    );
  }

  async reviewIn(
    memory: OwnedMemory,
    upkeepId: string,
  ): Promise<RetirementReview | null> {
    const found = await this.upkeeps.retirementIn(
      MemoryUpkeepId.of(upkeepId),
      TeamId.of(memory.teamId),
      MemoryId.of(memory.memoryId),
      OUTCOME_FINDING,
    );

    return found && reviewOf(found);
  }
}
