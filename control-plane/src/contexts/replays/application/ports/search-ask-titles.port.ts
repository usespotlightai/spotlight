import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const SEARCH_ASK_TITLES = Symbol('REPLAYS_SEARCH_ASK_TITLES');

// The team whose search asked under the names.
export interface SearchAskOwner {
  readonly workspaceId: WorkspaceId;
  readonly teamId: TeamId;
}

/**
 * What people read a search's asks by (maintenance asks for its patterns and
 * provides this port): the summary of the pattern each name was asked for, by
 * name. A name no pattern of the team asked under is left out.
 */
export interface SearchAskTitlesPort {
  of(
    owner: SearchAskOwner,
    names: readonly string[],
  ): Promise<ReadonlyMap<string, string>>;
}
