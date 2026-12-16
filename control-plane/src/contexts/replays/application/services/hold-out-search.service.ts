import type { SetHealths } from '@replays/application/services/set-healths.service';
import type { SignalledReplays } from '@replays/application/services/signalled-replays.service';
import type { CandidateRepository } from '@replays/domain/repositories/candidate.repository';
import type { ReplayRepository } from '@replays/domain/repositories/replay.repository';
import type { SearchRepository } from '@replays/domain/repositories/search.repository';
import { changesAmong, scoresOf } from '@replays/domain/services/search-scores';
import { changedScoresOf } from '@replays/domain/services/unchanged-candidates';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import type { SearchId } from '@replays/domain/value-objects/search-id.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { IdGeneratorPort } from '@shared-kernel/application/ports/id-generator.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';

export class HoldOutSearch {
  constructor(
    private readonly searches: SearchRepository,
    private readonly replays: ReplayRepository,
    private readonly ids: IdGeneratorPort,
    private readonly clock: ClockPort,
    private readonly transaction: TransactionPort,
    private readonly healths: SetHealths,
    private readonly candidates: CandidateRepository,
    private readonly signalled: SignalledReplays,
  ) {}

  async requested(searchId: SearchId): Promise<void> {
    const seen = await this.searches.find(searchId);

    if (!seen?.wantsHoldingOut) {
      return;
    }

    const { minGain } = await this.healths.standardAt(seen.station);
    const found = await this.candidates.findMany([
      seen.seed.candidateId,
      ...seen.proposals.map((each) => each.candidateId),
    ]);
    const seed = found.find((each) => each.id.equals(seen.seed.candidateId));

    if (!seed) {
      throw new InconsistentStateError('search', 'keeps its seed candidate');
    }

    const scoresPattern = seen.aim !== null && !seen.aim.provesOnCanary;
    const drops = !scoresPattern
      ? null
      : await this.signalled.dropsOf(
          seen,
          (await this.replays.ofSearch(seen.id)).map((each) => each.outcome()),
        );

    if (scoresPattern && drops === null) {
      return;
    }

    return this.transaction.inTransaction(async () => {
      const search = await this.searches.locked(searchId);

      if (!search?.wantsHoldingOut) {
        return;
      }

      const scores = scoresOf(
        search,
        (await this.replays.ofSearch(search.id)).map((each) => each.outcome()),
        minGain,
        changesAmong(found),
      );
      const heldOutSearch = search.heldOutFrom(
        changedScoresOf(scores, seed, found),
        () => ReplayId.of(this.ids.generate()),
        this.clock.now(),
        drops,
      );

      await this.searches.save(heldOutSearch);
    });
  }
}
