import { DraftingJob } from '@change-review/domain/value-objects/drafting-job.vo';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import {
  JOB_BACKOFF_MS,
  JOB_LEASE_MS,
  MAX_JOB_ATTEMPTS,
  MAX_WAIT_MS,
  PendingJob,
  WAIT_MS,
} from '@shared-kernel/domain/value-objects/pending-job.vo';
import { describe, expect, it } from 'vitest';

const NOON = new Date('2026-09-16T12:00:00Z');

const later = (ms: number): Date => new Date(NOON.getTime() + ms);

const LOST = later(JOB_LEASE_MS);

const asking = DraftingJob.fresh().lease(NOON);

const waiting = asking.wait(NOON);

describe('DraftingJob', () => {
  it('numbers its session when it asks, and takes over the one of a lost server at the cost of an attempt', () => {
    const over = asking.lease(LOST);

    expect(asking.round).toBe(1);
    expect(asking.takesOver).toBe(false);
    expect(over.round).toBe(1);
    expect(over.takesOver).toBe(true);
    expect(over.job.attempts).toBe(2);
  });

  it('works on no session after a retry, and numbers the next one anew', () => {
    const retried = asking.lease(LOST).scheduleRetry(LOST);

    expect(retried.session).toBeNull();
    expect(retried.lease(later(2 * JOB_LEASE_MS)).round).toBe(3);
  });

  it('waits from its first wait on, also after a server was lost, and not from when it asked', () => {
    expect(asking.job.waitingSince).toBeNull();
    expect(asking.lease(LOST).wait(LOST).job.waitingSince).toEqual(LOST);
    expect(
      waiting.lease(LOST).lease(later(2 * JOB_LEASE_MS)).job.waitingSince,
    ).toEqual(NOON);
  });

  it('tells since when it asks for its session, unless a server was lost before it said so', () => {
    expect(DraftingJob.fresh().askedAt).toBeNull();
    expect(asking.askedAt).toEqual(NOON);
    expect(waiting.lease(later(WAIT_MS)).askedAt).toEqual(NOON);
    expect(asking.lease(LOST).askedAt).toBeNull();
    expect(waiting.scheduleRetry(LOST).askedAt).toBeNull();
    expect(waiting.scheduleRetry(NOON).lease(LOST).askedAt).toEqual(LOST);
  });

  it('waits a day for its session, from its first wait on or from when a server asks for it next', () => {
    const rested = waiting.scheduleRetry(LOST);
    const next = later(JOB_LEASE_MS + JOB_BACKOFF_MS);

    expect(waiting.waitsUntil(LOST)).toEqual(later(MAX_WAIT_MS));
    expect(waiting.lease(LOST).waitsUntil(LOST)).toEqual(later(MAX_WAIT_MS));
    expect(asking.waitsUntil(NOON)).toEqual(later(MAX_WAIT_MS));
    expect(DraftingJob.fresh().waitsUntil(NOON)).toEqual(later(MAX_WAIT_MS));
    expect(rested.waitsUntil(LOST)).toEqual(
      new Date(next.getTime() + MAX_WAIT_MS),
    );
  });

  it('gives its try back when it steps back, and nothing of its day', () => {
    const second = asking.scheduleRetry(NOON).lease(LOST);
    const back = second.stepBack(LOST);

    expect([asking.unasked, second.unasked]).toEqual([true, true]);
    expect([waiting.unasked, back.unasked]).toEqual([false, false]);
    expect(back.session).toBeNull();
    expect(back.job.attempts).toBe(1);
    expect(back.job.waitingSince).toBeNull();
    expect(back.job.isDue(later(JOB_LEASE_MS + WAIT_MS - 1))).toBe(false);
    expect(back.lease(later(JOB_LEASE_MS + WAIT_MS)).round).toBe(2);
  });

  it('takes over while the day to wait is not over', () => {
    const lost = waiting.lease(later(WAIT_MS));

    expect(lost.lease(later(MAX_WAIT_MS - JOB_LEASE_MS)).takesOver).toBe(true);
    const late = lost.lease(later(MAX_WAIT_MS));
    expect(late.takesOver).toBe(false);
    expect(late.waitedTooLong).toBe(true);
    expect(late.exhausted).toBe(true);
    expect(late.round).toBe(1);

    const lastTry = DraftingJob.rehydrate(
      PendingJob.rehydrate({
        attempts: MAX_JOB_ATTEMPTS - 1,
        nextAttemptAt: LOST,
        waitingSince: NOON,
      }),
      MAX_JOB_ATTEMPTS - 1,
    );
    expect(lastTry.lease(LOST).takesOver).toBe(true);
    expect(lastTry.lease(later(MAX_WAIT_MS)).takesOver).toBe(false);
  });

  it('asks anew at once with the attempt it was on, in the time that is left to wait', () => {
    const over = waiting.lease(later(WAIT_MS)).lease(LOST);
    const anew = over.askAnew(LOST);

    expect(anew.session).toBeNull();
    expect(anew.job.attempts).toBe(1);
    expect(anew.job.isDue(LOST)).toBe(true);
    expect(anew.job.waitingSince).toEqual(NOON);
    expect(anew.lease(LOST).round).toBe(2);
    expect(over.askOnceMore(LOST).lease(LOST).round).toBe(MAX_JOB_ATTEMPTS);
    expect(over.askOnceMore(LOST).job.waitingSince).toEqual(NOON);
  });

  it('asks for one more session at the most when no server was there for a day to ask anew', () => {
    const found = asking.lease(LOST).askAnew(LOST);
    const foundLater = waiting.lease(later(WAIT_MS)).lease(LOST).askAnew(LOST);
    const back = new Date(LOST.getTime() + MAX_WAIT_MS);

    for (const each of [found, foundLater]) {
      const last = each.lease(back);

      expect(last.round).toBe(MAX_JOB_ATTEMPTS);
      expect(last.exhausted).toBe(true);
      // It is read for a day of its own.
      expect(last.waitedTooLong).toBe(false);
      expect(last.wait(back).exhausted).toBe(false);
    }
    expect(found.lease(new Date(back.getTime() - JOB_LEASE_MS)).round).toBe(2);
  });

  it('gives the next session only the time that is left when no server was there for less than a day', () => {
    const hours = (count: number) => later(count * 60 * 60 * 1000);
    const anew = waiting
      .lease(later(WAIT_MS))
      .lease(hours(20))
      .askAnew(hours(20));
    const next = anew.lease(hours(25));

    // The day since noon is over, so it is looked at once and given up.
    expect(next.round).toBe(2);
    expect(next.waitedTooLong).toBe(true);
    expect(next.wait(hours(25)).exhausted).toBe(true);
  });

  it('keeps its attempts after a day without a server when it is retried, and its session when it waits', () => {
    const back = later(3 * MAX_WAIT_MS);
    const firstWait = PendingJob.fresh().lease(NOON).wait(NOON);

    expect(asking.scheduleRetry(NOON).lease(back).round).toBe(2);
    expect(waiting.lease(back).round).toBe(1);
    // An old server left no number.
    expect(DraftingJob.rehydrate(firstWait, null).lease(back).round).toBe(1);
  });

  it('is woken only while it waits and nobody has it', () => {
    const last = PendingJob.rehydrate({
      attempts: MAX_JOB_ATTEMPTS,
      nextAttemptAt: later(WAIT_MS),
      waitingSince: NOON,
    });

    expect(waiting.wake(later(1)).job.isDue(later(1))).toBe(true);
    expect(waiting.wake(later(WAIT_MS))).toBe(waiting);
    expect(DraftingJob.rehydrate(last, 3).wake(later(1)).job).toBe(last);
    expect(asking.wake(later(1))).toBe(asking);
  });

  it('forgets a number that a server left which knows none and started afresh', () => {
    expect(DraftingJob.rehydrate(PendingJob.fresh(), 2).session).toBeNull();
    expect(DraftingJob.rehydrate(waiting.job, 2).session).toBeNull();
    expect(DraftingJob.rehydrate(waiting.job, 1).session).toBe(1);
    expect(DraftingJob.rehydrate(asking.job, 1).session).toBe(1);
  });

  it('is refused with a session that has no number', () => {
    for (const session of [0, 1.5]) {
      expect(() => DraftingJob.rehydrate(PendingJob.fresh(), session)).toThrow(
        InconsistentStateError,
      );
    }
  });
});

describe('a DraftingJob for the session a person asks for', () => {
  const again = DraftingJob.fresh().again();
  const asked = again.lease(NOON);

  it('has a number that none of the sessions before had, also when they were not kept', () => {
    expect(again.round).toBe(MAX_JOB_ATTEMPTS + 1);
    expect(again.finish().again().round).toBe(MAX_JOB_ATTEMPTS + 2);
    expect(
      DraftingJob.rehydrate(PendingJob.fresh(), again.session).again().round,
    ).toBe(MAX_JOB_ATTEMPTS + 2);
    expect(asking.finish().session).toBeNull();
  });

  it('is told apart by its stored number, which starts at 5: another limit of attempts needs those rows renumbered', () => {
    expect(MAX_JOB_ATTEMPTS).toBe(4);
    expect(DraftingJob.rehydrate(PendingJob.fresh(), 5).byPerson).toBe(true);
    expect(asking.byPerson).toBe(false);
  });

  it('goes on with that session whatever happens, and never asks for one of its own', () => {
    const afterLosses = asked.lease(LOST).lease(later(2 * JOB_LEASE_MS));

    for (const job of [
      asked,
      asked.wait(NOON).lease(later(WAIT_MS)),
      asked.stepBack(NOON).lease(LOST),
      asked.scheduleRetry(NOON).lease(LOST),
      afterLosses,
    ]) {
      expect(job.round).toBe(again.round);
      expect(job.takesOver).toBe(false);
      expect(DraftingJob.rehydrate(job.job, job.session).round).toBe(
        again.round,
      );
    }
    expect(afterLosses.exhausted).toBe(false);
  });

  it('awaits that session until a server asks for it, also after it stepped back', () => {
    expect(again.awaitsSession).toBe(true);
    expect(again.askedAt).toBeNull();
    expect(asked.awaitsSession).toBe(false);
    expect(asked.unasked).toBe(true);
    expect(asked.askedAt).toEqual(NOON);
    expect(asked.wait(NOON).awaitsSession).toBe(false);
    expect(asked.wait(NOON).lease(later(WAIT_MS)).unasked).toBe(false);
    expect(asked.lease(LOST).unasked).toBe(false);
    expect(asked.stepBack(NOON).awaitsSession).toBe(true);
    expect(asked.stepBack(NOON).lease(LOST).unasked).toBe(true);
  });

  it('has a day from when it waits for the session, however late a server takes it up', () => {
    const late = later(3 * MAX_WAIT_MS);
    const waits = again.lease(late).wait(late);

    expect(waits.job.waitingSince).toEqual(late);
    expect(waits.exhausted).toBe(false);
    expect(
      waits.wait(new Date(late.getTime() + MAX_WAIT_MS)).waitedTooLong,
    ).toBe(true);
  });
});
