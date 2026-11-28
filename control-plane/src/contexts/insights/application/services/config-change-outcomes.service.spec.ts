import { RemeasureConfigChangeOutcomes } from '@insights/application/services/remeasure-config-change-outcomes.service';
import { configChangeOutcomesOf } from '@insights/config-change-outcomes.fake-spec';
import { ConfigFingerprint } from '@insights/domain/value-objects/config-fingerprint.vo';
import { PersonAction } from '@insights/domain/value-objects/person-action.vo';
import {
  endedRecord,
  FIRST_CONFIG,
  SECOND_CONFIG,
} from '@insights/runs.fake-spec';
import { itemAt } from '@shared-kernel/domain/item-at';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { describe, expect, it, vi } from 'vitest';

const START = new Date('2026-11-01T09:00:00.000Z').getTime();
const MINUTE_MS = 60 * 1000;
const THIRD_CONFIG = ConfigFingerprint.of('c'.repeat(64));
const LATER = new Date('2026-11-20T09:00:00.000Z');
const LABEL_WAIT = 7 * 24 * 60 * MINUTE_MS;

const runOf = (
  number: number,
  config: {
    fingerprint: string;
    agentFingerprint?: string;
    ending?: 'completed' | 'failed' | 'cancelled';
    failure?: 'refused' | null;
  },
  labelled = false,
) => {
  const startedAt = new Date(START + number * MINUTE_MS);
  const endedAt = new Date(startedAt.getTime() + 30_000);
  const record = endedRecord(`run_${number}`, {
    taskId: `task_${number}`,
    startedAt,
    endedAt,
    ...config,
  });

  return labelled
    ? record.recordAction(
        PersonAction.of(
          'sent-back',
          new Date(endedAt.getTime() + MINUTE_MS),
          UserId.of('user_reviewer'),
        ),
      )
    : record;
};

const endedInOrder = async (
  station: ReturnType<typeof configChangeOutcomesOf>,
  records: readonly ReturnType<typeof runOf>[],
) => {
  for (const record of records) {
    await station.records.add(record);
    await station.ended(record);
  }
};

describe('config change outcomes', () => {
  it('opens no outcome when only the judge’s claims change', async () => {
    const station = configChangeOutcomesOf({ now: LATER });

    await endedInOrder(station, [
      runOf(1, { fingerprint: FIRST_CONFIG, agentFingerprint: FIRST_CONFIG }),
      runOf(2, { fingerprint: SECOND_CONFIG, agentFingerprint: FIRST_CONFIG }),
    ]);

    expect(station.outcomes.stored.size).toBe(0);
  });

  it('opens an outcome when the agent’s config changes', async () => {
    const station = configChangeOutcomesOf({ now: LATER });

    await endedInOrder(station, [
      runOf(1, { fingerprint: FIRST_CONFIG }),
      runOf(2, { fingerprint: SECOND_CONFIG }),
    ]);

    expect(
      [...station.outcomes.stored.values()].map((each) => each.change),
    ).toMatchObject([{ before: FIRST_CONFIG, after: SECOND_CONFIG }]);
  });

  it('closes an outcome as superseded with its partial numbers when a newer config change takes effect', async () => {
    const station = configChangeOutcomesOf({ now: LATER });

    await endedInOrder(station, [
      runOf(1, { fingerprint: FIRST_CONFIG }, true),
      runOf(2, { fingerprint: SECOND_CONFIG }, true),
      runOf(3, { fingerprint: SECOND_CONFIG }, true),
      runOf(4, { fingerprint: THIRD_CONFIG }),
    ]);

    const started = [...station.outcomes.stored.values()].sort(
      (one, other) =>
        one.change.tookEffectAt.getTime() - other.change.tookEffectAt.getTime(),
    );
    const cut = itemAt(started, 0);
    const newer = itemAt(started, 1);

    expect(cut?.window).toBe('superseded');
    expect(cut?.collected).toBe(2);
    expect(
      cut?.closing?.measures.every(
        (each) => each.verdict === null && each.difference === null,
      ),
    ).toBe(true);
    expect(newer?.window).toBe('collecting');
  });

  it('measures only the runs that ended in the station’s own work', async () => {
    const station = configChangeOutcomesOf({ now: LATER });

    await endedInOrder(station, [
      runOf(1, { fingerprint: FIRST_CONFIG }, true),
      runOf(2, { fingerprint: SECOND_CONFIG }, true),
      runOf(
        3,
        { fingerprint: SECOND_CONFIG, ending: 'failed', failure: 'refused' },
        true,
      ),
      runOf(4, { fingerprint: SECOND_CONFIG, ending: 'cancelled' }, true),
      runOf(5, { fingerprint: THIRD_CONFIG }),
    ]);

    const cut = [...station.outcomes.stored.values()].find(
      (each) => each.change.after === SECOND_CONFIG,
    );

    expect(cut?.window).toBe('superseded');
    expect(cut?.collected).toBe(1);
  });

  it('keeps a cut-short outcome open while one of its runs still waits for a label', async () => {
    const station = configChangeOutcomesOf({
      now: new Date(START + 60 * MINUTE_MS),
    });

    await endedInOrder(station, [
      runOf(1, { fingerprint: FIRST_CONFIG }, true),
      runOf(2, { fingerprint: SECOND_CONFIG }),
      runOf(3, { fingerprint: THIRD_CONFIG }),
    ]);

    expect(
      [...station.outcomes.stored.values()].map((each) => each.window),
    ).toEqual(['collecting', 'collecting']);
  });

  it('measures a waiting outcome again when the label wait of its run ends, with no other event', async () => {
    const station = configChangeOutcomesOf({
      now: new Date(START + 60 * MINUTE_MS),
    });
    const report = vi.fn();
    const remeasures = new RemeasureConfigChangeOutcomes(
      station.outcomes,
      station.service,
      station.clock,
      { report },
      { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    );

    await endedInOrder(station, [
      runOf(1, { fingerprint: FIRST_CONFIG }, true),
      runOf(2, { fingerprint: SECOND_CONFIG }),
      ...Array.from({ length: 10 }, (_, at) =>
        runOf(3 + at, { fingerprint: SECOND_CONFIG }, true),
      ),
    ]);

    const waiting = [...station.outcomes.stored.values()];
    const due = itemAt(waiting, 0)?.remeasureAt ?? null;

    expect(waiting.map((each) => each.window)).toEqual(['collecting']);
    expect(due).toEqual(new Date(START + 2 * MINUTE_MS + 30_000 + LABEL_WAIT));

    await remeasures.processDue();
    expect(
      [...station.outcomes.stored.values()].map((each) => each.window),
    ).toEqual(['collecting']);

    station.movedTo(new Date(START + 2 * MINUTE_MS + 30_000 + LABEL_WAIT));
    await remeasures.processDue();

    expect(
      [...station.outcomes.stored.values()].map((each) => ({
        window: each.window,
        collected: each.collected,
        remeasureAt: each.remeasureAt,
      })),
    ).toEqual([{ window: 'closed', collected: 10, remeasureAt: null }]);
    expect(report).not.toHaveBeenCalled();
  });
});
