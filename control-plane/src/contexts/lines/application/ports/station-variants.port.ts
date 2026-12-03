import type { ConfigurationProblem } from '@shared-kernel/domain/value-objects/configuration-problem.vo';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const STATION_VARIANTS = Symbol('STATION_VARIANTS');

export interface StationVariantView {
  readonly id: string;
  readonly lineId: string;
  readonly stationId: string;
  readonly block: unknown;
  readonly share: number;
  readonly openedAt: Date;
  readonly endsAt: Date;
}

export interface StationVariantOpening {
  readonly id: string;
  readonly workspaceId: WorkspaceId;
  readonly lineId: LineId;
  readonly stationId: StationId;
  readonly block: unknown;
  readonly share: number;
  readonly endsAt: Date;
}

type StationVariantRefusal =
  | 'no-station'
  | 'canary-off'
  | 'station-has-variant'
  | 'longer-than-window'
  | 'invalid-terms'
  | 'invalid-block';

export type StationVariantOpened =
  | { readonly outcome: 'opened' }
  | {
      readonly outcome: 'refused';
      readonly reason: StationVariantRefusal;
      readonly problems: readonly ConfigurationProblem[];
    };

export interface StationVariantsPort {
  // The variant a station runs now: none once it ended, or while its line's canary is off.
  at(stationId: StationId): Promise<StationVariantView | null>;

  open(opening: StationVariantOpening): Promise<StationVariantOpened>;

  close(stationId: StationId, variantId: string): Promise<void>;
}
