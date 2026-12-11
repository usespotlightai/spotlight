import type { HoldCause } from '@runs/domain/value-objects/hold-cause';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import type { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

const MINUTE = 60_000;

// The run let through when the hold expires keeps the others waiting until it ends without meeting the limit, or this long at most, should it never report.
const PROBE_TIMEOUT_MS = 30 * MINUTE;

// A limit that names no reset, or a rejected credential, is waited out for 15 min, then 30, 60 and 120 at most.
const FIRST_WAIT_MS = 15 * MINUTE;
const LONGEST_WAIT_MS = 120 * MINUTE;

// A weekly limit resets within a week; a reset said to be further off is not believed.
const LONGEST_RESET_MS = 7 * 24 * 60 * MINUTE;

/** The run let through once the hold expired, and when it ended without meeting it again, if it did. */
export interface Probe {
  readonly runId: RunId;
  readonly at: Date;
  readonly passedAt: Date | null;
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

/** A harness's model account in a workspace met its usage limit, or its provider rejected the runner's credential: Spotlight starts no run with it until the limit resets or a while passed, then lets one run through to see (R11-P3-4, R11-P3-14). */
export class HarnessHold {
  private constructor(
    readonly workspaceId: WorkspaceId,
    readonly harness: HarnessId,
    readonly cause: HoldCause,
    readonly since: Date,
    readonly until: Date,
    readonly strikes: number,
    readonly probe: Probe | null,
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

    return new HarnessHold(
      input.workspaceId,
      input.harness,
      input.cause,
      input.since,
      input.until,
      input.strikes,
      input.probe,
      input.version,
    );
  }

  /** A run met the limit, or had its credential rejected. One that started before the hold only confirms it, though a reset it names is believed and a rejected credential outweighs a limit. Once the hold expired, meeting it again waits longer, also for the run let through, which says what holds the harness now; a run meeting either after the hold lifted starts it over. */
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
      });
    }

    if (this.probe === null && now.getTime() < this.until.getTime()) {
      return this.with({
        cause: cause === 'rejected-credential' ? cause : this.cause,
        until: believed(resetsAt, now) ? resetsAt : this.until,
      });
    }

    const strikes = this.strikes + 1;

    return this.with({
      cause,
      until: untilOf(resetsAt, strikes, now),
      strikes,
      probe: null,
    });
  }

  /** A person asked to try again, or the credential a rejection held the harness for changed: the next claim is let through to see, unless a run let through is still out. */
  retried(now: Date): HarnessHold {
    return this.probe === null && now.getTime() < this.until.getTime()
      ? this.with({
          until: new Date(Math.max(now.getTime(), this.since.getTime())),
        })
      : this;
  }

  /** The workspace's key for the harness changed: a hold for a rejected credential lets the next claim through to see whether the new one works. */
  keyChanged(now: Date): HarnessHold {
    return this.cause === 'rejected-credential' ? this.retried(now) : this;
  }

  /** When runs may start again: when the limit resets or the wait ends, or once the run let through ended without meeting the hold's cause, or after a while should it never report. */
  get opensAt(): Date {
    if (!this.probe) {
      return this.until;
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
    return this.probe === null && now.getTime() >= this.until.getTime();
  }

  liftedAt(now: Date): boolean {
    return this.probe !== null && !this.holdsAt(now);
  }

  probedBy(runId: RunId): boolean {
    return this.probe?.runId.equals(runId) ?? false;
  }

  /** Lets this run through to see whether the limit reset; null when the hold lets none through now. */
  letThrough(runId: RunId, now: Date): HarnessHold | null {
    return this.letsAProbeAt(now)
      ? this.with({ probe: { runId, at: now, passedAt: null } })
      : null;
  }

  /** A claim of this run: the hold with the run let through as its probe, this hold when it no longer holds, or null while it keeps the run waiting. */
  admit(runId: RunId, now: Date): HarnessHold | null {
    const probing = this.letThrough(runId, now);

    if (probing) {
      return probing;
    }

    return this.holdsAt(now) ? null : this;
  }

  /** The run let through ended without meeting the hold's cause: the others may start. */
  passedBy(runId: RunId, now: Date): HarnessHold {
    return this.probe && this.probedBy(runId) && this.probe.passedAt === null
      ? this.with({ probe: { ...this.probe, passedAt: now } })
      : this;
  }

  /** The run let through was never claimed after all, so the next run may be let through. */
  unprobedBy(runId: RunId): HarnessHold {
    return this.probedBy(runId) ? this.with({ probe: null }) : this;
  }

  private with(
    part: Partial<
      Pick<HarnessHold, 'cause' | 'since' | 'until' | 'strikes' | 'probe'>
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
      this.version,
    );
  }
}
