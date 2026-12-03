import type { CanaryId } from '@replays/domain/value-objects/canary-id.vo';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const CANARY_NOTICES = Symbol('REPLAYS_CANARY_NOTICES');

export interface CanaryNotice {
  readonly workspaceId: WorkspaceId;
  readonly teamId: TeamId;
  readonly lineId: LineId;
  readonly stationId: StationId;
  readonly canaryId: CanaryId;
  // A canary says when it started and when it ended, each in its own notice.
  readonly on: 'start' | 'end';
  readonly headline: string;
  readonly points: readonly string[];
  readonly pullRequest: string | null;
}

export interface CanaryNoticesPort {
  notify(notice: CanaryNotice): Promise<void>;
}
