import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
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
    };

export interface BaseBuildFetchesPort {
  fetching(
    credential: HostCredential,
    buildId: string,
  ): Promise<BaseBuildFetch>;
}
