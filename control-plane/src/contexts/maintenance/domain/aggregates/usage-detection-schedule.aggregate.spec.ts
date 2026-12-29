import {
  DIGESTS_SETTLE_MS,
  SWEEP_EVERY_MS,
  UsageDetectionSchedule,
} from '@maintenance/domain/aggregates/usage-detection-schedule.aggregate';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-12-03T14:15:00.000Z');
const at = (ms: number): Date => new Date(NOW.getTime() + ms);
const LINE = LineId.of('line_1');

const sweptAt = (time: Date): UsageDetectionSchedule =>
  UsageDetectionSchedule.first(LINE, time).looked('sweep', time, time);

describe('the usage detection schedule of a line', () => {
  it('sweeps a new line at once, then every 6 hours', () => {
    const first = UsageDetectionSchedule.first(LINE, NOW);

    expect(first.isDue(NOW)).toBe(true);
    expect(first.scopeAt(NOW)).toBe('sweep');

    const swept = first.looked('sweep', NOW, at(5_000));

    expect(swept.sweepDueAt).toEqual(at(5_000 + SWEEP_EVERY_MS));
    expect(swept.isDue(at(SWEEP_EVERY_MS))).toBe(false);
    expect(swept.isDue(at(5_000 + SWEEP_EVERY_MS))).toBe(true);
  });

  it('has the digest detectors look 2 minutes after the first run digested since they last looked, however many follow (DOP-6)', () => {
    const digested = sweptAt(NOW)
      .digested(at(60_000))
      .digested(at(90_000))
      .digested(at(150_000));

    expect(digested.digestedAt).toEqual(at(60_000));
    expect(digested.dueAt).toEqual(at(60_000 + DIGESTS_SETTLE_MS));
    expect(digested.isDue(at(60_000 + DIGESTS_SETTLE_MS - 1))).toBe(false);
    expect(digested.isDue(at(60_000 + DIGESTS_SETTLE_MS))).toBe(true);
    expect(digested.scopeAt(at(60_000 + DIGESTS_SETTLE_MS))).toBe('digests');

    const looked = digested.looked(
      'digests',
      at(60_000 + DIGESTS_SETTLE_MS),
      at(60_000 + DIGESTS_SETTLE_MS + 1_000),
    );

    expect(looked.digestedAt).toBeNull();
    expect(looked.sweepDueAt).toEqual(digested.sweepDueAt);
  });

  it('keeps a run digested while it looked for the next look', () => {
    const lookAt = at(DIGESTS_SETTLE_MS);
    const looking = sweptAt(NOW).digested(NOW).leaseJob(lookAt);
    const during = looking.digested(at(DIGESTS_SETTLE_MS + 500));
    const looked = during.looked(
      'digests',
      lookAt,
      at(DIGESTS_SETTLE_MS + 1_000),
    );

    expect(looked.digestedAt).toEqual(at(DIGESTS_SETTLE_MS + 500));
    expect(looked.dueAt).toEqual(at(2 * DIGESTS_SETTLE_MS + 500));
    expect(looked.hasPendingJob).toBe(false);
  });

  it('keeps a run digested while a sweep runs for the next look', () => {
    const due = sweptAt(at(-SWEEP_EVERY_MS));
    const sweeping = due.leaseJob(NOW).digested(at(1_000));
    const looked = sweeping.looked('sweep', NOW, at(2_000));

    expect(looked.digestedAt).toEqual(at(1_000));
    expect(looked.dueAt).toEqual(at(1_000 + DIGESTS_SETTLE_MS));
  });

  it('notes no digested run when a sweep is due by the time it settled', () => {
    const near = sweptAt(at(-SWEEP_EVERY_MS + 60_000));

    expect(near.digested(NOW)).toBe(near);
  });

  it('makes a sweep due now when a person asks, and keeps one asked while it swept', () => {
    const asked = sweptAt(NOW).sweepAsked(at(1_000));

    expect(asked.sweepDueAt).toEqual(at(1_000));
    expect(asked.sweepAsked(at(2_000))).toBe(asked);
    expect(asked.looked('sweep', at(1_000), at(4_000)).sweepDueAt).toEqual(
      at(4_000 + SWEEP_EVERY_MS),
    );
    expect(
      sweptAt(NOW).sweepAsked(at(3_000)).looked('sweep', at(2_000), at(4_000))
        .sweepDueAt,
    ).toEqual(at(3_000));
  });

  it('keeps a sweep a person asked for while the sweep that was due runs', () => {
    const sweeping = UsageDetectionSchedule.first(LINE, NOW).leaseJob(NOW);
    const looked = sweeping
      .sweepAsked(at(1_000))
      .looked('sweep', NOW, at(2_000));

    expect(looked.sweepDueAt).toEqual(at(1_000));
    expect(looked.isDue(at(2_000))).toBe(true);
    expect(looked.scopeAt(at(2_000))).toBe('sweep');
  });

  it('leases a due look once, and waits for the next sweep after it kept failing', () => {
    const leased = UsageDetectionSchedule.first(LINE, NOW).leaseJob(NOW);

    expect(leased.hasPendingJob).toBe(true);
    expect(leased.isDue(NOW)).toBe(false);
    expect(() => sweptAt(NOW).leaseJob(NOW)).toThrow(
      'is leased while it is not due',
    );

    const dead = leased.deadLetter(at(1_000));

    expect(dead.hasPendingJob).toBe(false);
    expect(dead.sweepDueAt).toEqual(at(1_000 + SWEEP_EVERY_MS));
  });
});
