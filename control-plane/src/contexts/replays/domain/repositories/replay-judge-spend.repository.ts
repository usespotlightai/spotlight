import type { Money } from '@replays/domain/value-objects/money.vo';
import type { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

// What one judging session of a run of a replay outside a search cost: a station's calibration, or a check's replay.
export interface ReplayJudgeSpend {
  readonly workspaceId: WorkspaceId;
  readonly purpose: string;
  readonly key: string;
  readonly replayId: ReplayId;
  readonly lineId: LineId;
  readonly stationId: StationId;
  readonly spent: Money;
  readonly at: Date;
}

export interface ReplayJudgeSpendRepository {
  // One spend a session: a later report of the session replaces the earlier one.
  record(spend: ReplayJudgeSpend): Promise<void>;

  // What the line's month counts: judging its calibrations outside a search (DOP-77), and judging the runs of a check's baseline a second time, which the month holds while the verdicts are out. A check pays for the rest of its judging itself.
  ofLineCalibrationsSince(
    lineId: LineId,
    since: Date,
  ): Promise<readonly ReplayJudgeSpend[]>;

  ofReplays(ids: readonly ReplayId[]): Promise<readonly ReplayJudgeSpend[]>;
}
