import type { CanaryId } from '@replays/domain/value-objects/canary-id.vo';
import type { CanaryPass } from '@replays/domain/value-objects/canary-state';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const CANARY_STATIONS = Symbol('REPLAYS_CANARY_STATIONS');

// The line's canary settings.
export interface CanarySettings {
  readonly enabled: boolean;
  readonly share: number;
  readonly windowMilliseconds: number;
  readonly margin: number;
  readonly harmMargin: number;
  readonly onPass: CanaryPass;
}

export interface CanaryVariant {
  readonly canaryId: CanaryId;
  readonly workspaceId: WorkspaceId;
  readonly lineId: LineId;
  readonly stationId: StationId;
  readonly block: unknown;
  readonly share: number;
  readonly endsAt: Date;
}

export type CanaryVariantOpened =
  | { readonly outcome: 'opened' }
  // The station already runs a variant of something else.
  | { readonly outcome: 'taken' }
  | { readonly outcome: 'refused'; readonly reason: string };

export interface CanaryStationsPort {
  settingsOf(lineId: LineId): Promise<CanarySettings | null>;

  // Runs the config on the share of the station's tasks until it ends.
  open(variant: CanaryVariant): Promise<CanaryVariantOpened>;

  close(stationId: StationId, canaryId: CanaryId): Promise<void>;
}
