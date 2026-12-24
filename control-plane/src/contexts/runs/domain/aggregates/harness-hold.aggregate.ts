import { HarnessRetryCooldownError } from '@runs/domain/exceptions/harness-retry-cooldown.error';
import type { HoldCause } from '@runs/domain/value-objects/hold-cause';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import type { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

const MINUTE = 60_000;

// The run let through when the hold expires keeps the others waiting until it ends without meeting the limit, or this long at most, should it never report.
const PROBE_TIMEOUT_MS = 30 * MINUTE;

// A limit that names no reset, or a rejected credential, is waited out for 15 min, then 30, 60 and 120 at most.
const FIRST_WAIT_MS = 15 * MINUTE;
const LONGEST_WAIT_MS = 120 * MINUTE;

// A weekly limit resets within a week; a reset said to be further off is not believed.
const LONGEST_RESET_MS = 7 * 24 * 60 * MINUTE;

// After a run that a retry let through meets the hold again, a person's retry is refused for 5 min, then 10, 20 and 60 at most for each retry after that also met it, so that retries cannot hammer the account (R11-P3-91).
const FIRST_RETRY_COOLDOWN_MS = 5 * MINUTE;
const LONGEST_RETRY_COOLDOWN_MS = 60 * MINUTE;

const retryCooldownAfter = (failures: number): number =>
  Math.min(
    FIRST_RETRY_COOLDOWN_MS * 2 ** (failures - 1),
    LONGEST_RETRY_COOLDOWN_MS,
  );

// Why a run was let through: the hold expired, or a person asked to try again or the harness's key changed.
const PROBE_TRIGGERS = ['expiry', 'retry'] as const;

export type ProbeTrigger = (typeof PROBE_TRIGGERS)[number];

export const isProbeTrigger = (raw: string): raw is ProbeTrigger =>
  (PROBE_TRIGGERS as readonly string[]).includes(raw);

/** The run let through, why, and when it ended without meeting the hold again, if it did. */
export interface Probe {
  readonly runId: RunId;
  // The runner that claimed it; null when a server from before it was kept let the run through.
  readonly runner: RunnerId | null;
  readonly at: Date;
  readonly passedAt: Date | null;
  readonly trigger: ProbeTrigger;
}

const waitAfter = (strikes: number): number =>
  Math.min(FIRST_WAIT_MS * 2 ** (strikes - 1), LONGEST_WAIT_MS);

const believed = (resetsAt: Date | null, now: Date): resetsAt is Date =>
  resetsAt !== null &&
  resetsAt.getTime() > now.getTime() &&
  resetsAt.getTime() - now.getTime() <= LONGEST_RESET_MS;

const untilOf = (resetsAt: Date | null, strikes: number, now: Date): Date =>
  believed(resetsAt, now)
    ? resetsAt
    : new Date(now.getTime() + waitAfter(strikes));

/** A harness's model account in a workspace met its usage limit, or its provider rejected the runner's credential: Spotlight starts no run with it until the limit resets or a while passed, then lets one run through to see. A person's retry lets one run through before that, for example after a switch to another account; that run costs no strike, and its attempt costs the run nothing (R11-P3-4, R11-P3-14, R11-P3-91). */
export class HarnessHold {
  private constructor(
    readonly workspaceId: WorkspaceId,
    readonly harness: HarnessId,
    readonly cause: HoldCause,
    readonly since: Date,
    readonly until: Date,
    readonly strikes: number,
    readonly probe: Probe | null,
    // When a person asked to try again, or the harness's key changed, while no run is let through yet: the next claim is let through.
    readonly retryRequestedAt: Date | null,
    // Until when a person's retry is refused, because the run the last retry let through met the hold again.
    readonly retryCooldownUntil: Date | null,
    // How many retries in a row let a run through that met the hold again.
    readonly retryFailures: number,
    readonly version: number,
  ) {}

  static placed(input: {
    readonly workspaceId: WorkspaceId;
    readonly harness: HarnessId;
    readonly cause: HoldCause;
    readonly resetsAt: Date | null;
    readonly now: Date;
  }): HarnessHold {
    return new HarnessHold(
      input.workspaceId,
      input.harness,
      input.cause,
      input.now,
      untilOf(input.resetsAt, 1, input.now),
      1,
      null,
      null,
      null,
      0,
      0,
    );
  }

  static rehydrate(input: {
    readonly workspaceId: WorkspaceId;
    readonly harness: HarnessId;
    readonly cause: HoldCause;
    readonly since: Date;
    readonly until: Date;
    readonly strikes: number;
    readonly probe: Probe | null;
    readonly retryRequestedAt: Date | null;
    readonly retryCooldownUntil: Date | null;
    readonly retryFailures: number;
    readonly version: number;
  }): HarnessHold {
    if (!Number.isInteger(input.strikes) || input.strikes < 1) {
      throw new InconsistentStateError(
        'harness hold',
        `on ${input.harness.value} met the limit ${input.strikes} times`,
      );
    }
    if (input.until.getTime() < input.since.getTime()) {
      throw new InconsistentStateError(
        'harness hold',
        `on ${input.harness.value} ends before it began`,
      );
    }
    if (!Number.isInteger(input.retryFailures) || input.retryFailures < 0) {
      throw new InconsistentStateError(
        'harness hold',
        `on ${input.harness.value} counts ${input.retryFailures} failed retries`,
      );
    }

    return new HarnessHold(
      input.workspaceId,
      input.harness,
      input.cause,
      input.since,
      input.until,
      input.strikes,
      input.probe,
      // A control plane from before retries may let a run through while a retry waits; the run let through answers it.
      input.probe === null ? input.retryRequestedAt : null,
      input.retryCooldownUntil,
      input.retryFailures,
      input.version,
    );
  }

  /** A run met the limit, or had its credential rejected. One that started before the hold only confirms it, also while the run a retry let through is out, though a reset it names is believed and a rejected credential outweighs a limit; a retry asked for stays. The run a retry let through says what holds the harness now, with no strike, and retries wait a while. Once the hold expired, meeting it again waits longer, also for the run let through; a run meeting either after the hold lifted starts it over. */
  struck(
    cause: HoldCause,
    resetsAt: Date | null,
    now: Date,
    by: RunId,
  ): HarnessHold {
    if (this.liftedAt(now) && !this.probedBy(by)) {
      return this.with({
        cause,
        since: now,
        until: untilOf(resetsAt, 1, now),
        strikes: 1,
        probe: null,
        retryRequestedAt: null,
        retryCooldownUntil: null,
        retryFailures: 0,
      });
    }

    if (this.probe === null && now.getTime() < this.until.getTime()) {
      return this.with({
        cause: cause === 'rejected-credential' ? cause : this.cause,
        until: believed(resetsAt, now) ? resetsAt : this.until,
      });
    }

    // Only a run claimed before the hold can report while the run a retry let through is out, so it only confirms the hold too.
    if (this.probe?.trigger === 'retry' && !this.probedBy(by)) {
      return this.with({
        cause: cause === 'rejected-credential' ? cause : this.cause,
        until: believed(resetsAt, now) ? resetsAt : this.until,
      });
    }

    if (this.isRetryProbe(by)) {
      return this.with({
        cause,
        until: believed(resetsAt, now)
          ? resetsAt
          : new Date(
              Math.max(
                this.until.getTime(),
                now.getTime() + waitAfter(this.strikes),
              ),
            ),
        probe: null,
        retryCooldownUntil: new Date(
          now.getTime() + retryCooldownAfter(this.retryFailures + 1),
        ),
        retryFailures: this.retryFailures + 1,
      });
    }

    const strikes = this.strikes + 1;

    return this.with({
      cause,
      until: untilOf(resetsAt, strikes, now),
      strikes,
      probe: null,
      retryRequestedAt: null,
    });
  }

  /** A person asked to try again: the next claim is let through to see, unless a run let through is still out or the hold no longer holds. A retry is refused for a few minutes after the run the last retry let through met the hold again. */
  retried(now: Date): HarnessHold {
    if (
      this.retryCooldownUntil !== null &&
      now.getTime() < this.retryCooldownUntil.getTime()
    ) {
      throw new HarnessRetryCooldownError(
        this.harness.value,
        this.retryCooldownUntil,
      );
    }

    return this.retryRequested(now);
  }

  /** The workspace's key for the harness changed: a hold for a rejected credential lets the next claim through to see whether the new one works. */
  keyChanged(now: Date): HarnessHold {
    return this.cause === 'rejected-credential'
      ? this.retryRequested(now)
      : this;
  }

  /** Whether this run is the one a retry let through and has not yet passed the hold, so that meeting the hold again costs it no attempt. */
  isRetryProbe(runId: RunId): boolean {
    return (
      this.probedBy(runId) &&
      this.probe?.trigger === 'retry' &&
      this.probe.passedAt === null
    );
  }

  /** When runs may start again: when the limit resets or the wait ends, or at once for the one run a retry lets through, or once the run let through ended without meeting the hold's cause, or after a while should it never report. */
  get opensAt(): Date {
    if (!this.probe) {
      return this.retryRequestedAt ?? this.until;
    }

    return (
      this.probe.passedAt ??
      new Date(this.probe.at.getTime() + PROBE_TIMEOUT_MS)
    );
  }

  holdsAt(now: Date): boolean {
    return now.getTime() < this.opensAt.getTime();
  }

  letsAProbeAt(now: Date): boolean {
    return this.probe === null && now.getTime() >= this.opensAt.getTime();
  }

  liftedAt(now: Date): boolean {
    return this.probe !== null && !this.holdsAt(now);
  }

  probedBy(runId: RunId): boolean {
    return this.probe?.runId.equals(runId) ?? false;
  }

  /** Lets this run through to see whether the limit reset, or whether a retry works; null when the hold lets none through now. */
  letThrough(
    runId: RunId,
    now: Date,
    by: RunnerId | null = null,
  ): HarnessHold | null {
    if (!this.letsAProbeAt(now)) {
      return null;
    }

    const trigger: ProbeTrigger =
      this.retryRequestedAt !== null && now.getTime() < this.until.getTime()
        ? 'retry'
        : 'expiry';

    return this.with({
      probe: { runId, runner: by, at: now, passedAt: null, trigger },
      retryRequestedAt: null,
    });
  }

  /** A claim of this run: the hold with the run let through as its probe, this hold when it no longer holds, or null while it keeps the run waiting. */
  admit(
    runId: RunId,
    now: Date,
    by: RunnerId | null = null,
  ): HarnessHold | null {
    const probing = this.letThrough(runId, now, by);

    if (probing) {
      return probing;
    }

    return this.holdsAt(now) ? null : this;
  }

  /** The run let through ended without meeting the hold's cause: the others may start, and the next retry waits for no cooldown. */
  passedBy(runId: RunId, now: Date): HarnessHold {
    return this.probe && this.probedBy(runId) && this.probe.passedAt === null
      ? this.with({
          probe: { ...this.probe, passedAt: now },
          retryCooldownUntil: null,
          retryFailures: 0,
        })
      : this;
  }

  /** The run let through was never claimed after all, or left that runner, so the next run may be let through, for the retry it was let through for too. Another runner may have claimed it since as the one let through, and that claim stays it. Once the run got past the hold, the others may start whatever becomes of it. */
  unprobedBy(runId: RunId, by: RunnerId | null = null): HarnessHold {
    if (
      !this.probe ||
      !this.probedBy(runId) ||
      this.probe.passedAt !== null ||
      (by !== null && this.probe.runner?.equals(by) === false)
    ) {
      return this;
    }

    return this.with({
      probe: null,
      retryRequestedAt: this.probe.trigger === 'retry' ? this.probe.at : null,
    });
  }

  // The hold keeps its end, so that a run that started before it still only confirms it.
  private retryRequested(now: Date): HarnessHold {
    return this.probe === null && this.holdsAt(now)
      ? this.with({
          retryRequestedAt: new Date(
            Math.max(now.getTime(), this.since.getTime()),
          ),
        })
      : this;
  }

  private with(
    part: Partial<
      Pick<
        HarnessHold,
        | 'cause'
        | 'since'
        | 'until'
        | 'strikes'
        | 'probe'
        | 'retryRequestedAt'
        | 'retryCooldownUntil'
        | 'retryFailures'
      >
    >,
  ): HarnessHold {
    return new HarnessHold(
      this.workspaceId,
      this.harness,
      part.cause ?? this.cause,
      part.since ?? this.since,
      part.until ?? this.until,
      part.strikes ?? this.strikes,
      part.probe === undefined ? this.probe : part.probe,
      part.retryRequestedAt === undefined
        ? this.retryRequestedAt
        : part.retryRequestedAt,
      part.retryCooldownUntil === undefined
        ? this.retryCooldownUntil
        : part.retryCooldownUntil,
      part.retryFailures ?? this.retryFailures,
      this.version,
    );
  }
}
