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

  // What judging the line's replays outside a search cost that its month counts, as monthJudgingOf says for each.
  ofLineCountedSince(
    lineId: LineId,
    since: Date,
  ): Promise<readonly ReplayJudgeSpend[]>;

  ofReplays(ids: readonly ReplayId[]): Promise<readonly ReplayJudgeSpend[]>;
}
