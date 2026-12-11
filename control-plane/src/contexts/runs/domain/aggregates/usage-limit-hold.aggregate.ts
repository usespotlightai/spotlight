import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import type { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

const MINUTE = 60_000;

// The run let through when the hold expires keeps the others waiting until it ends without meeting the limit, or this long at most, should it never report.
const PROBE_TIMEOUT_MS = 30 * MINUTE;

// A limit that names no reset is waited out for 15 min, then 30, 60 and 120 at most.
const FIRST_WAIT_MS = 15 * MINUTE;
const LONGEST_WAIT_MS = 120 * MINUTE;

// A weekly limit resets within a week; a reset said to be further off is not believed.
const LONGEST_RESET_MS = 7 * 24 * 60 * MINUTE;

/** The run let through once the hold expired, and when it ended without meeting the limit, if it did. */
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

/** A harness's model account in a workspace met its usage limit: Spotlight starts no run with it until the limit resets, then lets one run through to see (R11-P3-4). */
export class UsageLimitHold {
  private constructor(
    readonly workspaceId: WorkspaceId,
    readonly harness: HarnessId,
    readonly since: Date,
    readonly until: Date,
    readonly strikes: number,
    readonly probe: Probe | null,
    readonly version: number,
  ) {}

  static placed(input: {
    readonly workspaceId: WorkspaceId;
    readonly harness: HarnessId;
    readonly resetsAt: Date | null;
    readonly now: Date;
  }): UsageLimitHold {
    return new UsageLimitHold(
      input.workspaceId,
      input.harness,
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
    readonly since: Date;
    readonly until: Date;
    readonly strikes: number;
    readonly probe: Probe | null;
    readonly version: number;
  }): UsageLimitHold {
    if (!Number.isInteger(input.strikes) || input.strikes < 1) {
      throw new InconsistentStateError(
        'usage-limit hold',
        `on ${input.harness.value} met the limit ${input.strikes} times`,
      );
    }
    if (input.until.getTime() < input.since.getTime()) {
      throw new InconsistentStateError(
        'usage-limit hold',
        `on ${input.harness.value} ends before it began`,
      );
    }

    return new UsageLimitHold(
      input.workspaceId,
      input.harness,
      input.since,
      input.until,
      input.strikes,
      input.probe,
      input.version,
    );
  }

  /** A run met the limit. One that started before the hold only confirms it, though a reset it names is believed. Once the hold expired, meeting the limit again waits longer, also for the run let through; a run meeting a new limit after the hold lifted starts it over. */
  limitedAgain(resetsAt: Date | null, now: Date, by: RunId): UsageLimitHold {
    if (this.liftedAt(now) && !this.probedBy(by)) {
      return this.with({
        since: now,
        until: untilOf(resetsAt, 1, now),
        strikes: 1,
        probe: null,
      });
    }

    if (this.probe === null && now.getTime() < this.until.getTime()) {
      return this.with({
        until: believed(resetsAt, now) ? resetsAt : this.until,
      });
    }

    const strikes = this.strikes + 1;

    return this.with({
      until: untilOf(resetsAt, strikes, now),
      strikes,
      probe: null,
    });
  }

  /** When runs may start again: when the limit resets, or once the run let through ended without meeting it, or after a while should it never report. */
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
  letThrough(runId: RunId, now: Date): UsageLimitHold | null {
    return this.letsAProbeAt(now)
      ? this.with({ probe: { runId, at: now, passedAt: null } })
      : null;
  }

  /** A claim of this run: the hold with the run let through as its probe, this hold when it no longer holds, or null while it keeps the run waiting. */
  admit(runId: RunId, now: Date): UsageLimitHold | null {
    const probing = this.letThrough(runId, now);

    if (probing) {
      return probing;
    }

    return this.holdsAt(now) ? null : this;
  }

  /** The run let through ended without meeting the limit: the others may start. */
  passedBy(runId: RunId, now: Date): UsageLimitHold {
    return this.probe && this.probedBy(runId) && this.probe.passedAt === null
      ? this.with({ probe: { ...this.probe, passedAt: now } })
      : this;
  }

  /** The run let through was never claimed after all, so the next run may be let through. */
  unprobedBy(runId: RunId): UsageLimitHold {
    return this.probedBy(runId) ? this.with({ probe: null }) : this;
  }

  private with(
    part: Partial<
      Pick<UsageLimitHold, 'since' | 'until' | 'strikes' | 'probe'>
    >,
  ): UsageLimitHold {
    return new UsageLimitHold(
      this.workspaceId,
      this.harness,
      part.since ?? this.since,
      part.until ?? this.until,
      part.strikes ?? this.strikes,
      part.probe === undefined ? this.probe : part.probe,
      this.version,
    );
  }
}
