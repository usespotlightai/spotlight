import type { PatternRepository } from '@maintenance/domain/repositories/pattern.repository';
import { patternAskingAs } from '@maintenance/infrastructure/acl/search-ask-name';
import type { SearchAskTitlesPort } from '@replays/application/ports/search-ask-titles.port';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export class SearchAskTitles implements SearchAskTitlesPort {
  constructor(private readonly patterns: Pick<PatternRepository, 'find'>) {}

  async of(
    workspaceId: WorkspaceId,
    names: readonly string[],
  ): Promise<ReadonlyMap<string, string>> {
    const titled = await Promise.all(
      names.map(async (name) => {
        const patternId = patternAskingAs(name);
        const pattern = patternId && (await this.patterns.find(patternId));

        return pattern?.workspaceId.equals(workspaceId)
          ? [[name, pattern.summary] as const]
          : [];
      }),
    );

    return new Map(titled.flat());
  }
}
