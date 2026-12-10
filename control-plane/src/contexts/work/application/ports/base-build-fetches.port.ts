import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const BASE_BUILD_FETCHES = Symbol('BASE_BUILD_FETCHES');

export interface HostCredential {
  readonly bearer: string | undefined;
  readonly trust: string | undefined;
}

export type BaseBuildFetch =
  | { readonly kind: 'unauthorized' }
  | { readonly kind: 'unknown' }
  | {
      readonly kind: 'fetching';
      readonly workspaceId: WorkspaceId;
      readonly lineId: LineId;
      readonly repositories: readonly Repository[];
    };

export interface BaseBuildFetchesPort {
  fetching(
    credential: HostCredential,
    buildId: string,
  ): Promise<BaseBuildFetch>;
}
