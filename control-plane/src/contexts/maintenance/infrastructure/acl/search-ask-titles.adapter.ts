import type { PatternRepository } from '@maintenance/domain/repositories/pattern.repository';
import { patternAskingAs } from '@maintenance/infrastructure/acl/search-ask-name';
import type {
  SearchAskOwner,
  SearchAskTitlesPort,
} from '@replays/application/ports/search-ask-titles.port';

export class SearchAskTitles implements SearchAskTitlesPort {
  constructor(private readonly patterns: Pick<PatternRepository, 'find'>) {}

  async of(
    owner: SearchAskOwner,
    names: readonly string[],
  ): Promise<ReadonlyMap<string, string>> {
    const titles = new Map<string, string>();

    for (const name of new Set(names)) {
      const patternId = patternAskingAs(name);
      const pattern = patternId && (await this.patterns.find(patternId));

      if (
        pattern?.workspaceId.equals(owner.workspaceId) &&
        pattern.teamId.equals(owner.teamId)
      ) {
        titles.set(name, pattern.summary);
      }
    }

    return titles;
  }
}
