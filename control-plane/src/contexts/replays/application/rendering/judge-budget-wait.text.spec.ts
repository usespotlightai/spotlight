import { judgeBudgetWaitText } from '@replays/application/rendering/judge-budget-wait.text';
import { JudgeBudgetWait } from '@replays/domain/value-objects/judge-budget-wait.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const waitOf = (kind: 'proposal' | 'judged-twice', sized: boolean) =>
  JudgeBudgetWait.of({
    station: {
      workspaceId: WorkspaceId.of('workspace_1'),
      teamId: TeamId.of('team_1'),
      lineId: LineId.of('line_1'),
      stationId: StationId.of('station_1'),
    },
    kind,
    estimate: Money.of(2.7, 'USD'),
    committed: Money.of(178.5, 'USD'),
    ceiling: Money.of(180, 'USD'),
    sized,
    at: new Date('2026-12-14T22:36:00Z'),
  });

describe('judgeBudgetWaitText', () => {
  it('names the monthly ceiling that proves a waiting proposal', () => {
    expect(judgeBudgetWaitText(waitOf('proposal', false))).toBe(
      "A judge proposal waits on the line's monthly search ceiling; raise monthly_ceiling to at least 181.20 USD to prove it.",
    );
  });

  it('asks a line whose month Spotlight sizes to set the ceiling for judging twice', () => {
    expect(judgeBudgetWaitText(waitOf('judged-twice', true))).toBe(
      "Judging the newest reading twice waits on the line's monthly search ceiling; set monthly_ceiling to at least 181.20 USD.",
    );
  });
});
