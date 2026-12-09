import {
  aReplay,
  NOW,
  ranToEnd,
  runIds,
  slots,
} from '@replays/domain/replays.fake-spec';
import { Money } from '@replays/domain/value-objects/money.vo';
import {
  outcomeFrom,
  storedOutcome,
} from '@replays/infrastructure/persistence/drizzle/mappers/replay-outcome.mapper';
import type { replayOutcome } from '@replays/infrastructure/persistence/drizzle/schemas/replays.schema';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { describe, expect, it } from 'vitest';

type OutcomeRow = typeof replayOutcome.$inferSelect;

const measured = ranToEnd(
  aReplay({ count: 1 }).reserving(slots(1), runIds(), new Date()),
  RunId.of('replay_run_0'),
  'completed',
  0.5,
);

const rowOf = (outcome: OutcomeRow['outcome']): OutcomeRow => ({
  replayId: measured.id.value,
  workspaceId: measured.workspaceId.value,
  teamId: measured.teamId.value,
  lineId: measured.station.lineId.value,
  stationId: measured.station.stationId.value,
  setId: measured.outcome().setId.value,
  candidateId: measured.outcome().candidateId.value,
  searchId: null,
  state: measured.current,
  servesAsBaseline: false,
  healthSampleGroup: null,
  sampledAt: NOW,
  startedAt: NOW,
  endedAt: null,
  outcome,
});

describe('outcomeFrom', () => {
  it('reads back what a run measured, as stored', () => {
    const read = outcomeFrom(rowOf(storedOutcome(measured.outcome())));

    expect(read.entries[0]?.measures).toEqual({
      steps: 10,
      errors: null,
      ms: 60_000,
      harnessCost: Money.of(0.5, 'USD'),
      meteredCalls: 0,
      meteredCost: null,
      tokens: 150,
    });
  });

  it('reads an outcome stored before errors were counted as not knowing them', () => {
    const stored = storedOutcome(measured.outcome());
    const before = {
      ...stored,
      entries: stored.entries.map(({ measures, ...each }) => ({
        ...each,
        measures: measures && {
          steps: measures.steps,
          ms: measures.ms,
          harnessCost: measures.harnessCost,
          meteredCalls: measures.meteredCalls,
          meteredCost: measures.meteredCost,
          tokens: measures.tokens,
        },
      })),
    };

    expect(outcomeFrom(rowOf(before)).entries[0]?.measures?.errors).toBeNull();
  });
});
