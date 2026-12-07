import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const SEARCH_ASK_TITLES = Symbol('REPLAYS_SEARCH_ASK_TITLES');

/**
 * What people read a search's asks by (maintenance asks for its patterns and
 * provides this port): the summary of the pattern each name was asked for, by
 * name. A name no pattern of the workspace asked under is left out.
 */
export interface SearchAskTitlesPort {
  of(
    workspaceId: WorkspaceId,
    names: readonly string[],
  ): Promise<ReadonlyMap<string, string>>;
}
