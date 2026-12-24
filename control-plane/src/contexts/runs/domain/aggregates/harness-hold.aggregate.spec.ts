import { HarnessHold } from '@runs/domain/aggregates/harness-hold.aggregate';
import { HarnessRetryCooldownError } from '@runs/domain/exceptions/harness-retry-cooldown.error';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-12-10T11:46:00.000Z');
const RESET = new Date('2026-12-10T14:20:00.000Z');
const MINUTE = 60_000;
const later = (ms: number, from = NOW) => new Date(from.getTime() + ms);

const RUN = RunId.of('run_1');
const PROBE = RunId.of('run_probe');
const OTHER = RunId.of('run_other');

const placed = (resetsAt: Date | null = RESET) =>
  HarnessHold.placed({
    workspaceId: WorkspaceId.of('ws_1'),
    harness: HarnessId.of('claude-code'),
    cause: 'usage-limit',
    resetsAt,
    now: NOW,
  });

const rejected = () =>
  HarnessHold.placed({
    workspaceId: WorkspaceId.of('ws_1'),
    harness: HarnessId.of('claude-code'),
    cause: 'rejected-credential',
    resetsAt: null,
    now: NOW,
  });

// A hold as Spotlight keeps it.
const stored = () => ({
  workspaceId: WorkspaceId.of('ws_1'),
  harness: HarnessId.of('claude-code'),
  cause: 'usage-limit' as const,
  since: NOW,
  until: RESET,
  strikes: 1,
  probe: null,
  retryRequestedAt: null,
  retryCooldownUntil: null,
  retryFailures: 0,
  version: 3,
});

const FIRST = RunnerId.of('runner_1');
const SECOND = RunnerId.of('runner_2');

const letThrough = (
  hold: HarnessHold,
  runId: RunId,
  at: Date,
  by: RunnerId | null = null,
) => {
  const probing = hold.letThrough(runId, at, by);

  if (!probing) {
    throw new Error('the hold let no run through');
  }

  return probing;
};

describe('HarnessHold (R11-P3-4)', () => {
  it('holds every run until the limit resets', () => {
    const hold = placed();

    expect(hold.holdsAt(later(MINUTE))).toBe(true);
    expect(hold.holdsAt(RESET)).toBe(false);
    expect(hold.opensAt).toEqual(RESET);
  });

  it('waits 15 min, then twice as long each time the run let through meets it again, at most 2 h, for a limit that names no reset', () => {
    const strike = (hold: HarnessHold) =>
      letThrough(hold, PROBE, hold.until).struck(
        'usage-limit',
        null,
        hold.until,
        PROBE,
      );
    const first = placed(null);
    const second = strike(first);
    const third = strike(second);
    const fourth = strike(third);
    const fifth = strike(fourth);

    expect(first.until).toEqual(later(15 * MINUTE));
    expect(second.until).toEqual(later(30 * MINUTE, first.until));
    expect(third.until).toEqual(later(60 * MINUTE, second.until));
    expect(fifth.strikes).toBe(5);
    expect(fifth.until).toEqual(later(120 * MINUTE, fourth.until));
  });

  it('is not lengthened by runs that met the limit before it, though it takes a reset they name', () => {
    const hold = placed(null);

    expect(hold.struck('usage-limit', null, later(MINUTE), RUN)).toEqual(hold);
    expect(hold.struck('usage-limit', RESET, later(MINUTE), RUN).until).toEqual(
      RESET,
    );
    expect(hold.struck('usage-limit', RESET, later(MINUTE), RUN).strikes).toBe(
      1,
    );
  });

  it('waits longer when a run meets the limit after the hold expired, before any was let through', () => {
    const late = placed(null).struck(
      'usage-limit',
      null,
      later(15 * MINUTE),
      RUN,
    );

    expect(late.strikes).toBe(2);
    expect(late.until).toEqual(later(45 * MINUTE));
  });

  it('does not believe a reset in the past or more than a week off', () => {
    expect(placed(later(-MINUTE)).until).toEqual(later(15 * MINUTE));
    expect(placed(later(8 * 24 * 60 * MINUTE)).until).toEqual(
      later(15 * MINUTE),
    );
  });

  it('lets one run through once the limit resets, and holds the rest until it ends past the limit', () => {
    const hold = placed();

    expect(hold.letThrough(PROBE, later(-MINUTE, RESET), null)).toBeNull();

    const probing = letThrough(hold, PROBE, RESET);

    expect(probing.letThrough(OTHER, RESET, null)).toBeNull();
    expect(probing.holdsAt(later(29 * MINUTE, RESET))).toBe(true);

    const passed = probing.passedBy(PROBE, later(20 * MINUTE, RESET));

    expect(passed.holdsAt(later(20 * MINUTE, RESET))).toBe(false);
    expect(passed.liftedAt(later(20 * MINUTE, RESET))).toBe(true);
    expect(probing.passedBy(OTHER, later(20 * MINUTE, RESET))).toBe(probing);
  });

  it('lets the others go 30 min after the run let through, should it never report', () => {
    const probing = letThrough(placed(), PROBE, RESET);

    expect(probing.holdsAt(later(30 * MINUTE, RESET))).toBe(false);
  });

  it('waits longer when the run let through meets the limit, even after the others went', () => {
    const probing = letThrough(placed(null), PROBE, later(15 * MINUTE));
    const late = probing.struck('usage-limit', null, later(50 * MINUTE), PROBE);

    expect(late.strikes).toBe(2);
    expect(late.probe).toBeNull();
    expect(late.until).toEqual(later(80 * MINUTE));
  });

  it('starts over when another run meets a limit after the hold lifted', () => {
    const lifted = letThrough(placed(), PROBE, RESET).passedBy(
      PROBE,
      later(5 * MINUTE, RESET),
    );
    const anew = lifted.struck(
      'usage-limit',
      null,
      later(60 * MINUTE, RESET),
      OTHER,
    );

    expect(anew.strikes).toBe(1);
    expect(anew.since).toEqual(later(60 * MINUTE, RESET));
    expect(anew.until).toEqual(later(75 * MINUTE, RESET));
  });

  it('lets the next run through when the one let through was not claimed after all', () => {
    const probing = letThrough(placed(), PROBE, RESET);

    expect(probing.unprobedBy(OTHER, null, RESET)).toBe(probing);
    expect(
      probing.unprobedBy(PROBE, null, RESET).letThrough(OTHER, RESET, null),
    ).not.toBeNull();
  });

  it('stays with the next attempt of the run let through when it hears late that the attempt before left', () => {
    const probing = letThrough(placed(), PROBE, RESET, SECOND);

    expect(probing.unprobedBy(PROBE, FIRST, RESET)).toBe(probing);
    expect(probing.unprobedBy(PROBE, SECOND, RESET).probe).toBeNull();
  });

  it('lets the next run through at any word that the run let through left when it, or the word, names no runner', () => {
    expect(
      letThrough(placed(), PROBE, RESET).unprobedBy(PROBE, FIRST, RESET).probe,
    ).toBeNull();
    expect(
      letThrough(placed(), PROBE, RESET, SECOND).unprobedBy(PROBE, null, RESET)
        .probe,
    ).toBeNull();
  });

  it('stays lifted when it hears that the run which got past it left', () => {
    const lifted = letThrough(placed(), PROBE, RESET).passedBy(
      PROBE,
      later(MINUTE, RESET),
    );

    expect(lifted.unprobedBy(PROBE, null, later(2 * MINUTE, RESET))).toBe(
      lifted,
    );
  });

  it('stays lifted when it hears only after 30 min that the run let through left', () => {
    const probing = letThrough(placed(), PROBE, RESET, FIRST);

    expect(probing.unprobedBy(PROBE, FIRST, later(30 * MINUTE, RESET))).toBe(
      probing,
    );
    expect(
      probing.unprobedBy(PROBE, FIRST, later(29 * MINUTE, RESET)).probe,
    ).toBeNull();
  });

  it('admits a claim as the probe once the hold expired, keeps the others waiting, and admits all once the probe passed', () => {
    const hold = placed();

    expect(hold.admit(PROBE, later(-MINUTE, RESET), null)).toBeNull();

    const probing = hold.admit(PROBE, RESET, null);

    expect(probing?.probedBy(PROBE)).toBe(true);
    expect(probing?.admit(OTHER, RESET, null)).toBeNull();

    const lifted = probing?.passedBy(PROBE, later(MINUTE, RESET));

    expect(lifted?.admit(OTHER, later(2 * MINUTE, RESET), null)).toBe(lifted);
  });

  it('reads back only a hold that met the limit and ends after it began', () => {
    const read = stored();

    expect(HarnessHold.rehydrate(read).version).toBe(3);
    expect(() => HarnessHold.rehydrate({ ...read, strikes: 0 })).toThrow(
      InconsistentStateError,
    );
    expect(() =>
      HarnessHold.rehydrate({ ...read, until: later(-MINUTE) }),
    ).toThrow(InconsistentStateError);
    expect(() => HarnessHold.rehydrate({ ...read, retryFailures: -1 })).toThrow(
      InconsistentStateError,
    );
  });

  it('keeps the run let through and drops a retry asked for at the same time, as a control plane from before retries may leave it (R11-P3-91)', () => {
    const read = HarnessHold.rehydrate({
      ...stored(),
      probe: {
        runId: PROBE,
        runner: null,
        at: NOW,
        passedAt: null,
        trigger: 'expiry',
      },
      retryRequestedAt: NOW,
    });

    expect(read.probedBy(PROBE)).toBe(true);
    expect(read.retryRequestedAt).toBeNull();
  });
});

describe('HarnessHold for a rejected credential (R11-P3-14)', () => {
  it('holds every run for 15 min, then lets one through to see, and waits twice as long each time that one is rejected again', () => {
    const hold = rejected();

    expect(hold.cause).toBe('rejected-credential');
    expect(hold.holdsAt(later(14 * MINUTE))).toBe(true);
    expect(hold.letThrough(PROBE, later(14 * MINUTE), null)).toBeNull();

    const again = letThrough(hold, PROBE, hold.until).struck(
      'rejected-credential',
      null,
      hold.until,
      PROBE,
    );

    expect(again.strikes).toBe(2);
    expect(again.until).toEqual(later(30 * MINUTE, hold.until));
    expect(again.holdsAt(later(29 * MINUTE, hold.until))).toBe(true);
  });

  it('lets the next claim through at once when a person retries or the harness’s key changes', () => {
    const at = later(2 * MINUTE);

    expect(
      rejected().retried(at).letThrough(PROBE, at, null)?.probedBy(PROBE),
    ).toBe(true);
    expect(
      rejected().keyChanged(at).letThrough(PROBE, at, null)?.probedBy(PROBE),
    ).toBe(true);
  });

  it('leaves a run let through to answer, and a usage limit to reset, when the key changes', () => {
    const at = later(2 * MINUTE);
    const probing = letThrough(rejected().retried(at), PROBE, at);

    expect(probing.retried(later(MINUTE, at))).toBe(probing);
    expect(placed().keyChanged(at)).toEqual(placed());
    expect(placed().keyChanged(at).holdsAt(at)).toBe(true);
  });

  it('is lifted once the run let through ends without its credential rejected', () => {
    const at = later(2 * MINUTE);
    const lifted = letThrough(rejected().retried(at), PROBE, at).passedBy(
      PROBE,
      later(MINUTE, at),
    );

    expect(lifted.holdsAt(later(MINUTE, at))).toBe(false);
  });

  it('turns to a usage limit when the run let through meets the limit instead, and a rejection outweighs a limit it confirms', () => {
    const limited = letThrough(rejected(), PROBE, later(15 * MINUTE)).struck(
      'usage-limit',
      RESET,
      later(15 * MINUTE),
      PROBE,
    );

    expect(limited.cause).toBe('usage-limit');
    expect(limited.until).toEqual(RESET);
    expect(
      placed().struck('rejected-credential', null, later(MINUTE), RUN).cause,
    ).toBe('rejected-credential');
    expect(
      rejected().struck('usage-limit', RESET, later(MINUTE), RUN).cause,
    ).toBe('rejected-credential');
  });
});

describe('HarnessHold for a usage limit a person retries (R11-P3-91)', () => {
  const NEXT_RESET = new Date('2026-12-10T16:20:00.000Z');

  it('lets the next claim through at once, before the limit resets', () => {
    const at = later(2 * MINUTE);

    expect(placed().holdsAt(at)).toBe(true);
    expect(
      placed().retried(at).letThrough(PROBE, at, null)?.probedBy(PROBE),
    ).toBe(true);
  });

  it('opens for every run once the run let through ends without meeting the limit', () => {
    const at = later(2 * MINUTE);
    const lifted = letThrough(placed().retried(at), PROBE, at).passedBy(
      PROBE,
      later(MINUTE, at),
    );

    expect(lifted.holdsAt(later(MINUTE, at))).toBe(false);
    expect(lifted.admit(OTHER, later(MINUTE, at), null)).toBe(lifted);
  });

  it('holds again until the new reset when the run let through meets the limit again', () => {
    const at = later(2 * MINUTE);
    const again = letThrough(placed().retried(at), PROBE, at).struck(
      'usage-limit',
      NEXT_RESET,
      later(MINUTE, at),
      PROBE,
    );

    expect(again.cause).toBe('usage-limit');
    expect(again.probe).toBeNull();
    expect(again.until).toEqual(NEXT_RESET);
    expect(again.holdsAt(later(MINUTE, RESET))).toBe(true);
    expect(again.letThrough(OTHER, later(MINUTE, at), null)).toBeNull();
  });

  it('costs no strike when the run a retry let through meets the limit again, unlike the run let through once the hold expired', () => {
    const at = later(2 * MINUTE);
    const retried = letThrough(placed(null).retried(at), PROBE, at);
    const expired = letThrough(placed(null), PROBE, placed(null).until);

    expect(retried.isRetryProbe(PROBE)).toBe(true);
    expect(expired.isRetryProbe(PROBE)).toBe(false);
    expect(
      retried.struck('usage-limit', null, later(MINUTE, at), PROBE).strikes,
    ).toBe(1);
    expect(
      expired.struck('usage-limit', null, placed(null).until, PROBE).strikes,
    ).toBe(2);
  });

  it('refuses a retry for 5 min after the run the last retry let through met the limit again', () => {
    const at = later(2 * MINUTE);
    const met = letThrough(placed().retried(at), PROBE, at).struck(
      'usage-limit',
      NEXT_RESET,
      at,
      PROBE,
    );

    expect(() => met.retried(later(4 * MINUTE, at))).toThrow(
      HarnessRetryCooldownError,
    );
    expect(
      met
        .retried(later(5 * MINUTE, at))
        .letThrough(OTHER, later(5 * MINUTE, at), null)
        ?.isRetryProbe(OTHER),
    ).toBe(true);
  });

  it('keeps the hold’s end, so that a run that started before it and reports late only confirms it, and the retry stays', () => {
    const at = later(2 * MINUTE);
    const retried = placed().retried(at);
    const late = retried.struck('usage-limit', null, later(MINUTE, at), RUN);

    expect(retried.until).toEqual(RESET);
    expect(late.strikes).toBe(1);
    expect(late.until).toEqual(RESET);
    expect(
      late.letThrough(PROBE, later(MINUTE, at), null)?.isRetryProbe(PROBE),
    ).toBe(true);
  });

  it('keeps the run a retry let through out when a run that started before the hold reports the limit late', () => {
    const at = later(2 * MINUTE);
    const probing = letThrough(placed().retried(at), PROBE, at);
    const late = probing.struck('usage-limit', null, later(MINUTE, at), RUN);

    expect(late.strikes).toBe(1);
    expect(late.isRetryProbe(PROBE)).toBe(true);
  });

  it('charges the run a retry let through once it passed the hold and meets it later in the same run', () => {
    const at = later(2 * MINUTE);
    const passed = letThrough(placed().retried(at), PROBE, at).passedBy(
      PROBE,
      later(MINUTE, at),
    );

    expect(passed.isRetryProbe(PROBE)).toBe(false);
    expect(
      passed.struck('usage-limit', null, later(2 * MINUTE, at), PROBE).strikes,
    ).toBe(2);
  });

  it('refuses retries for 5, 10, 20 and at most 60 min as retries in a row meet the hold again', () => {
    const failedRetry = (hold: HarnessHold, at: Date) =>
      letThrough(hold.retried(at), PROBE, at).struck(
        'usage-limit',
        RESET,
        at,
        PROBE,
      );
    let hold = placed();
    let at = later(MINUTE);
    const cooldowns: number[] = [];

    for (let each = 0; each < 5; each++) {
      hold = failedRetry(hold, at);
      cooldowns.push(
        ((hold.retryCooldownUntil?.getTime() ?? 0) - at.getTime()) / MINUTE,
      );
      at = hold.retryCooldownUntil ?? at;
    }

    expect(cooldowns).toEqual([5, 10, 20, 40, 60]);
    expect(hold.retryFailures).toBe(5);
  });

  it('forgets failed retries once a run let through passes the hold, or a new hold starts', () => {
    const at = later(MINUTE);
    const failed = letThrough(placed().retried(at), PROBE, at).struck(
      'usage-limit',
      RESET,
      at,
      PROBE,
    );
    const passed = letThrough(failed, OTHER, RESET).passedBy(
      OTHER,
      later(MINUTE, RESET),
    );
    const anew = letThrough(failed, OTHER, RESET).struck(
      'usage-limit',
      null,
      later(31 * MINUTE, RESET),
      RUN,
    );

    expect(failed.retryFailures).toBe(1);
    expect(passed).toMatchObject({
      retryFailures: 0,
      retryCooldownUntil: null,
    });
    expect(anew).toMatchObject({ retryFailures: 0, retryCooldownUntil: null });
  });

  it('lets one run through for two retries, and the next run when the one let through was never claimed', () => {
    const at = later(2 * MINUTE);
    const probing = letThrough(placed().retried(at).retried(at), PROBE, at);

    expect(probing.retried(at)).toBe(probing);
    expect(probing.letThrough(OTHER, at, null)).toBeNull();
    expect(
      probing
        .unprobedBy(PROBE, null, at)
        .letThrough(OTHER, at, null)
        ?.isRetryProbe(OTHER),
    ).toBe(true);
  });
});
