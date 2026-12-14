import { JudgeBudgetWakes } from '@replays/application/services/judge-budget-wakes.service';
import { ReplaySet } from '@replays/domain/aggregates/replay-set.aggregate';
import { JudgeBudgetWait } from '@replays/domain/value-objects/judge-budget-wait.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import { ReplaySetId } from '@replays/domain/value-objects/replay-set-id.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-12-14T23:00:00Z');
const LINE = LineId.of('line_1');

const stationOf = (id: string) => ({
  workspaceId: WorkspaceId.of('workspace_1'),
  teamId: TeamId.of('team_1'),
  lineId: LINE,
  stationId: StationId.of(id),
});

const waitAt = (id: string) =>
  JudgeBudgetWait.of({
    station: stationOf(id),
    kind: 'proposal',
    estimate: Money.of(2.7, 'USD'),
    committed: Money.of(178.5, 'USD'),
    ceiling: Money.of(160, 'USD'),
    sized: false,
    at: NOW,
  });

const setAt = (id: string) =>
  ReplaySet.create({
    id: ReplaySetId.of(`set_${id}`),
    station: stationOf(id),
    at: NOW,
  });

// The judge looks again as JudgeProposals does: a raised ceiling lets the waiting proposal start, which clears the wait.
const wakesWith = (
  waiting: readonly JudgeBudgetWait[],
  sets: readonly ReplaySet[],
) => {
  const waits = new Map(
    waiting.map((each) => [each.station.stationId.value, each]),
  );
  const proposed: string[] = [];
  const read: string[] = [];
  const wakes = new JudgeBudgetWakes(
    {
      atLine: async (lineId) =>
        [...waits.values()].filter((each) =>
          each.station.lineId.equals(lineId),
        ),
      clearAtStation: async (stationId) => {
        waits.delete(stationId.value);
      },
      clearAtLine: async (lineId) => {
        for (const [key, each] of waits) {
          if (each.station.lineId.equals(lineId)) {
            waits.delete(key);
          }
        }
      },
    },
    {
      ofStation: async (stationId) => {
        read.push(stationId.value);
        return (
          sets.find((each) => each.station.stationId.equals(stationId)) ?? null
        );
      },
    },
    {
      lookedAgain: async (set) => {
        proposed.push(set.station.stationId.value);
        waits.delete(set.station.stationId.value);
      },
    },
  );

  return { wakes, waits, proposed, read };
};

describe('JudgeBudgetWakes (R11-P3-57)', () => {
  it('looks again at each station of a changed line whose judging waits on the month, so a raised ceiling proposes', async () => {
    const { wakes, waits, proposed } = wakesWith(
      [waitAt('station_1'), waitAt('station_2')],
      [setAt('station_1'), setAt('station_2')],
    );

    await wakes.lineChanged(LINE, false);

    expect(proposed).toEqual(['station_1', 'station_2']);
    expect(waits.size).toBe(0);
  });

  it('looks at no station when nothing on the line waits', async () => {
    const { wakes, proposed, read } = wakesWith([], [setAt('station_1')]);

    await wakes.lineChanged(LINE, false);

    expect(read).toEqual([]);
    expect(proposed).toEqual([]);
  });

  it('clears the wait of a station gone from the line without looking at it', async () => {
    const { wakes, waits, proposed } = wakesWith(
      [waitAt('station_1')],
      [setAt('station_1').stationLeft(NOW)],
    );

    await wakes.lineChanged(LINE, false);

    expect(proposed).toEqual([]);
    expect(waits.size).toBe(0);
  });

  it('clears every wait of a deleted line', async () => {
    const { wakes, waits, proposed } = wakesWith(
      [waitAt('station_1'), waitAt('station_2')],
      [setAt('station_1')],
    );

    await wakes.lineChanged(LINE, true);

    expect(proposed).toEqual([]);
    expect(waits.size).toBe(0);
  });
});
