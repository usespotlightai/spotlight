import type { ReplayCheckRepository } from '@replays/domain/repositories/replay-check.repository';
import type { ReplayRepository } from '@replays/domain/repositories/replay.repository';
import type { SearchRepository } from '@replays/domain/repositories/search.repository';
import type { ReplaySetId } from '@replays/domain/value-objects/replay-set-id.vo';
import type { SearchId } from '@replays/domain/value-objects/search-id.vo';
import type { SetHolder } from '@replays/domain/value-objects/set-holder';
import { SetUsers } from '@replays/domain/value-objects/set-users.vo';
import { firstOf } from '@shared-kernel/domain/item-at';

export class SetUsage {
  constructor(
    private readonly searches: SearchRepository,
    private readonly replays: ReplayRepository,
    private readonly checks: ReplayCheckRepository,
  ) {}

  // Without a search that is about to stop, and the replays that stop with it.
  async of(
    setId: ReplaySetId,
    without: SearchId | null = null,
  ): Promise<SetUsers> {
    const search = await this.searchOf(setId, without);

    return SetUsers.of({
      searches: search ? [search] : [],
      replays: await this.replaysOf(setId, without),
      checks: await this.checks.awaitingBaselineOfSet(setId),
    });
  }

  async holderOf(
    setId: ReplaySetId,
    without: SearchId | null = null,
  ): Promise<SetHolder | null> {
    const search = await this.searchOf(setId, without);

    if (search) {
      return { kind: 'search', id: search.id };
    }

    const replay = (await this.replaysOf(setId, without)).find(
      (each) => each.isInProgress,
    );

    if (replay) {
      return replay.searchId
        ? { kind: 'search', id: replay.searchId }
        : { kind: 'replay', id: replay.id };
    }

    const check = firstOf(await this.checks.awaitingBaselineOfSet(setId));

    return check ? { kind: 'check', id: check.id } : null;
  }

  private async searchOf(setId: ReplaySetId, without: SearchId | null) {
    const search = await this.searches.activeOfSet(setId);

    return search && without?.equals(search.id) === true ? null : search;
  }

  private async replaysOf(setId: ReplaySetId, without: SearchId | null) {
    return (await this.replays.ofSet(setId)).filter(
      (each) => !(without && each.searchId?.equals(without) === true),
    );
  }
}
