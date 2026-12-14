import type { JudgeBudgetWait } from '@replays/domain/value-objects/judge-budget-wait.vo';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';

// The judging each station waits to do on the line's monthly search ceiling: one wait a station, the latest look's.
export interface JudgeBudgetWaitRepository {
  atStation(stationId: StationId): Promise<JudgeBudgetWait | null>;

  atLine(lineId: LineId): Promise<readonly JudgeBudgetWait[]>;

  // Replaces the station's earlier wait.
  record(wait: JudgeBudgetWait): Promise<void>;

  clearAtStation(stationId: StationId): Promise<void>;

  clearAtLine(lineId: LineId): Promise<void>;

  clearOfTeam(teamId: TeamId): Promise<void>;
}
