import type { Page } from '@shared-kernel/application/dto/page.dto';

export interface EndedPlatformRunner {
  readonly runnerId: string;
  readonly workspaceId: string;
  readonly startedAt: Date;
  readonly claimedAt: Date | null;
  readonly endedAt: Date;
}

export interface EndedPlatformRunnersRequest {
  // The runners that ended at or after since, and before until.
  readonly since: Date;
  readonly until: Date;
  readonly after: string | null;
  readonly limit: number;
}

export const ENDED_PLATFORM_RUNNERS = Symbol('ENDED_PLATFORM_RUNNERS');

// Reads the ended runners of the platform pools of every workspace, in the order they ended.
export interface EndedPlatformRunnersPort {
  list(
    request: EndedPlatformRunnersRequest,
  ): Promise<Page<EndedPlatformRunner>>;
}
