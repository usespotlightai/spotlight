import { UsageLimitHold } from '@runs/domain/aggregates/usage-limit-hold.aggregate';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-12-10T11:46:00.000Z');
const RESET = new Date('2026-12-10T14:20:00.000Z');
const MINUTE = 60_000;
const later = (ms: number, from = NOW) => new Date(from.getTime() + ms);

const placed = (resetsAt: Date | null = RESET) =>
  UsageLimitHold.placed({
    workspaceId: WorkspaceId.of('ws_1'),
    harness: HarnessId.of('claude-code'),
    resetsAt,
    now: NOW,
  });

describe('UsageLimitHold (R11-P3-4)', () => {
  it('holds every run until the limit resets', () => {
    const hold = placed();

    expect(hold.holdsAt(later(MINUTE))).toBe(true);
    expect(hold.holdsAt(RESET)).toBe(false);
    expect(hold.opensAt).toEqual(RESET);
  });

  it('waits 15 min, then twice as long each time the run let through meets it again, at most 2 h, for a limit that names no reset', () => {
    const strike = (hold: UsageLimitHold) =>
      hold
        .probedBy(RunId.of('run_probe'), hold.until)
        .limitedAgain(null, hold.until);
    const first = placed(null);
    const second = strike(first);
    const third = strike(second);
    const fifth = strike(strike(third));

    expect(first.until).toEqual(later(15 * MINUTE));
    expect(second.until).toEqual(later(30 * MINUTE, first.until));
    expect(third.until).toEqual(later(60 * MINUTE, second.until));
    expect(fifth.strikes).toBe(5);
    expect(fifth.until.getTime() - fifth.opensAt.getTime()).toBe(0);
    expect(fifth.until.getTime() - strike(third).until.getTime()).toBe(
      120 * MINUTE,
    );
  });

  it('is not lengthened by runs that met the limit before it, though it takes a reset they name', () => {
    const hold = placed(null);

    expect(hold.limitedAgain(null, later(MINUTE))).toEqual(hold);
    expect(hold.limitedAgain(RESET, later(MINUTE)).until).toEqual(RESET);
    expect(hold.limitedAgain(RESET, later(MINUTE)).strikes).toBe(1);
  });

  it('waits longer when a run meets the limit after the hold expired, before any was let through', () => {
    const late = placed(null).limitedAgain(null, later(15 * MINUTE));

    expect(late.strikes).toBe(2);
    expect(late.until).toEqual(later(45 * MINUTE));
  });

  it('does not believe a reset in the past or more than a week off', () => {
    expect(placed(later(-MINUTE)).until).toEqual(later(15 * MINUTE));
    expect(placed(later(8 * 24 * 60 * MINUTE)).until).toEqual(
      later(15 * MINUTE),
    );
  });

  it('lets one run through once the limit resets, and holds the rest while that run may still meet it', () => {
    const hold = placed();

    expect(hold.letsAProbeAt(later(-MINUTE, RESET))).toBe(false);
    expect(hold.letsAProbeAt(RESET)).toBe(true);

    const probed = hold.probedBy(RunId.of('run_probe'), RESET);

    expect(probed.letsAProbeAt(RESET)).toBe(false);
    expect(probed.probedBy(RunId.of('run_other'), RESET)).toBe(probed);
    expect(probed.holdsAt(later(MINUTE, RESET))).toBe(true);
    expect(probed.holdsAt(later(2 * MINUTE, RESET))).toBe(false);
    expect(probed.liftedAt(later(2 * MINUTE, RESET))).toBe(true);
  });

  it('holds again when the run let through meets the limit, waiting longer', () => {
    const again = placed(null)
      .probedBy(RunId.of('run_probe'), later(15 * MINUTE))
      .limitedAgain(null, later(16 * MINUTE));

    expect(again.probe).toBeNull();
    expect(again.strikes).toBe(2);
    expect(again.until).toEqual(later(46 * MINUTE));
  });

  it('starts over when a run meets the limit after the hold lifted', () => {
    const lifted = placed().probedBy(RunId.of('run_probe'), RESET);
    const anew = lifted.limitedAgain(null, later(60 * MINUTE, RESET));

    expect(anew.strikes).toBe(1);
    expect(anew.since).toEqual(later(60 * MINUTE, RESET));
    expect(anew.until).toEqual(later(75 * MINUTE, RESET));
  });

  it('reads back only a hold that met the limit and ends after it began', () => {
    const stored = {
      workspaceId: WorkspaceId.of('ws_1'),
      harness: HarnessId.of('claude-code'),
      since: NOW,
      until: RESET,
      strikes: 1,
      probe: null,
      version: 3,
    };

    expect(UsageLimitHold.rehydrate(stored).version).toBe(3);
    expect(() => UsageLimitHold.rehydrate({ ...stored, strikes: 0 })).toThrow(
      InconsistentStateError,
    );
    expect(() =>
      UsageLimitHold.rehydrate({ ...stored, until: later(-MINUTE) }),
    ).toThrow(InconsistentStateError);
  });
});
