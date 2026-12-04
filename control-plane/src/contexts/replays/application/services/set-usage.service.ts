import type { ReplayCheckRepository } from '@replays/domain/repositories/replay-check.repository';
import type { ReplayRepository } from '@replays/domain/repositories/replay.repository';
import type { SearchRepository } from '@replays/domain/repositories/search.repository';
import type { ReplaySetId } from '@replays/domain/value-objects/replay-set-id.vo';
import type { SetHolder } from '@replays/domain/value-objects/set-holder';
import { SetUsers } from '@replays/domain/value-objects/set-users.vo';
import { firstOf } from '@shared-kernel/domain/item-at';

export class SetUsage {
  constructor(
    private readonly searches: SearchRepository,
    private readonly replays: ReplayRepository,
    private readonly checks: ReplayCheckRepository,
  ) {}

  async of(setId: ReplaySetId): Promise<SetUsers> {
    const search = await this.searches.activeOfSet(setId);

    return SetUsers.of({
      searches: search ? [search] : [],
      replays: await this.replays.ofSet(setId),
      checks: await this.checks.awaitingBaselineOfSet(setId),
    });
  }

  async holderOf(setId: ReplaySetId): Promise<SetHolder | null> {
    const search = await this.searches.activeOfSet(setId);

    if (search) {
      return { kind: 'search', id: search.id };
    }

    const replay = (await this.replays.ofSet(setId)).find(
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
}
