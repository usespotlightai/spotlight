import { JudgeBudgetWait } from '@replays/domain/value-objects/judge-budget-wait.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import { SearchPolicy } from '@replays/domain/value-objects/search-policy.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const usd = (amount: number) => Money.of(amount, 'USD');

const NOW = new Date('2026-12-14T23:00:00Z');

const STATION = {
  workspaceId: WorkspaceId.of('workspace_1'),
  teamId: TeamId.of('team_1'),
  lineId: LineId.of('line_1'),
  stationId: StationId.of('station_1'),
};

const waitOf = (estimate: number, kind: 'proposal' | 'judged-twice') =>
  JudgeBudgetWait.of({
    station: STATION,
    kind,
    estimate: usd(estimate),
    committed: usd(178.5),
    ceiling: usd(180),
    sized: false,
    at: new Date('2026-12-14T22:36:00Z'),
  });

const policyOf = (enabled: boolean, monthlyCeiling: number | null) =>
  SearchPolicy.of({
    enabled,
    monthlyCeiling,
    currency: 'USD',
    ceiling: 20,
    periodMilliseconds: 1,
    onAlert: true,
    cooldownMilliseconds: 1,
    agent: null,
    iterations: null,
    repeats: null,
    objective: null,
    requestsPerDay: 3,
  });

describe('JudgeBudgetWait', () => {
  it('needs what the month committed and what the judging would cost', () => {
    expect(waitOf(2.7, 'proposal').needed.amount).toBeCloseTo(181.2);
  });

  it('keeps the wait that needs the higher ceiling, so raising to it lets both go ahead', () => {
    const proposal = waitOf(2.7, 'proposal');
    const twice = waitOf(4.5, 'judged-twice');

    expect(JudgeBudgetWait.furthest([proposal, twice])).toBe(twice);
    expect(JudgeBudgetWait.furthest([twice, proposal])).toBe(twice);
    expect(JudgeBudgetWait.furthest([])).toBeNull();
  });

  it('waits no longer once the month it waited in is over', () => {
    expect(
      waitOf(2.7, 'proposal').holdsUnder(
        policyOf(true, 180),
        new Date('2027-01-01T00:05:00Z'),
      ),
    ).toBe(false);
  });

  it('still waits until the line writes a monthly ceiling that pays for it', () => {
    const wait = waitOf(2.7, 'proposal');

    expect(wait.holdsUnder(policyOf(true, 180), NOW)).toBe(true);
    expect(wait.holdsUnder(policyOf(true, null), NOW)).toBe(true);
    expect(wait.holdsUnder(policyOf(true, 182), NOW)).toBe(false);
    expect(wait.holdsUnder(policyOf(false, 180), NOW)).toBe(false);
    expect(wait.holdsUnder(null, NOW)).toBe(false);
  });
});
