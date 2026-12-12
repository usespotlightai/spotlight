import type { MemorySetRepository } from '@memory/domain/repositories/memory-set.repository';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';

export class DeleteTeamMemories {
  constructor(
    private readonly sets: MemorySetRepository,
    private readonly transaction: TransactionPort,
    private readonly clock: ClockPort,
  ) {}

  async deleteForTeam(teamId: TeamId): Promise<void> {
    for (const set of await this.sets.ofTeam(teamId)) {
      await this.transaction.inTransaction(() =>
        this.sets.save(
          set.delete(this.clock.now(), ChangeActor.spotlight(set.workspaceId)),
        ),
      );
    }
  }
}
