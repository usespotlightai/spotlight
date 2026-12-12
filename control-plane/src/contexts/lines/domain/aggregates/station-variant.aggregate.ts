import {
  type CanaryTerms,
  isTaskShare,
} from '@lines/domain/value-objects/canary-policy.vo';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import type { JsonObject } from '@shared-kernel/domain/json-value';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export interface StationVariantState {
  readonly id: string;
  readonly workspaceId: WorkspaceId;
  readonly lineId: LineId;
  readonly stationId: StationId;
  // The station block the variant runs in place of the station's own.
  readonly block: JsonObject;
  readonly share: number;
  readonly openedAt: Date;
  readonly endsAt: Date;
  readonly version: number;
}

type ShareRange = CanaryTerms['share'];

// A variant runs on the share of a station's tasks a canary takes, within the range replays publishes for it.
const takesShare = (share: number, range: ShareRange): boolean =>
  isTaskShare(share) && share >= range.least && share <= range.most;

const problemOf = (state: StationVariantState): string | null => {
  // A stored variant opened within the range; the station_variant_share_check keeps it there.
  if (!isTaskShare(state.share)) {
    return 'runs on a share not above 0 and below 1';
  }

  return state.endsAt.getTime() <= state.openedAt.getTime()
    ? 'ends before it opens'
    : null;
};

// A station config run on a share of a station's live tasks, chosen by task, in place of the station's own until it ends.
export class StationVariant {
  private constructor(private readonly state: StationVariantState) {}

  static takesShare(share: number, range: ShareRange): boolean {
    return takesShare(share, range);
  }

  static open(
    state: Omit<StationVariantState, 'version'>,
    range: ShareRange,
  ): StationVariant {
    if (!takesShare(state.share, range)) {
      throw new InconsistentStateError(
        'station variant',
        `runs on a share outside ${range.least} to ${range.most}`,
      );
    }

    return StationVariant.rehydrate({ ...state, version: 0 });
  }

  static rehydrate(state: StationVariantState): StationVariant {
    const problem = problemOf(state);

    if (problem !== null) {
      throw new InconsistentStateError('station variant', problem);
    }

    return new StationVariant(state);
  }

  get id(): string {
    return this.state.id;
  }

  get workspaceId(): WorkspaceId {
    return this.state.workspaceId;
  }

  get lineId(): LineId {
    return this.state.lineId;
  }

  get stationId(): StationId {
    return this.state.stationId;
  }

  get block(): JsonObject {
    return this.state.block;
  }

  get share(): number {
    return this.state.share;
  }

  get openedAt(): Date {
    return this.state.openedAt;
  }

  get endsAt(): Date {
    return this.state.endsAt;
  }

  get version(): number {
    return this.state.version;
  }

  runsAt(now: Date): boolean {
    return now.getTime() < this.state.endsAt.getTime();
  }

  // It runs on its own line while the line's canary is on, until it ends.
  runsOn(
    line: { readonly id: string; readonly canaryOn: boolean },
    now: Date,
  ): boolean {
    return (
      line.id === this.state.lineId.value && line.canaryOn && this.runsAt(now)
    );
  }
}
