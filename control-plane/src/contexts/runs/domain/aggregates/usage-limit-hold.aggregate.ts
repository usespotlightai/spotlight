import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import type { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

const MINUTE = 60_000;

// After the first run let through once the hold expires, the others wait this long for it to meet the limit again.
const PROBE_GRACE_MS = 2 * MINUTE;

// A limit that names no reset is waited out for 15 min, then 30, 60 and 120 at most.
const FIRST_WAIT_MS = 15 * MINUTE;
const LONGEST_WAIT_MS = 120 * MINUTE;

// A weekly limit resets within a week; a reset said to be further off is not believed.
const LONGEST_RESET_MS = 7 * 24 * 60 * MINUTE;

interface Probe {
  readonly runId: RunId;
  readonly at: Date;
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

  /** Another run met the limit. One that started before the hold only confirms it, and a reset it names is believed; once the hold expired or let a run through, meeting the limit again waits longer, and after the hold lifted it starts over. */
  limitedAgain(resetsAt: Date | null, now: Date): UsageLimitHold {
    if (this.liftedAt(now)) {
      return UsageLimitHold.placed({
        workspaceId: this.workspaceId,
        harness: this.harness,
        resetsAt,
        now,
      }).at(this.version);
    }

    if (this.probe === null && now.getTime() < this.until.getTime()) {
      return new UsageLimitHold(
        this.workspaceId,
        this.harness,
        this.since,
        believed(resetsAt, now) ? resetsAt : this.until,
        this.strikes,
        null,
        this.version,
      );
    }

    const strikes = this.strikes + 1;

    return new UsageLimitHold(
      this.workspaceId,
      this.harness,
      this.since,
      untilOf(resetsAt, strikes, now),
      strikes,
      null,
      this.version,
    );
  }

  private at(version: number): UsageLimitHold {
    return new UsageLimitHold(
      this.workspaceId,
      this.harness,
      this.since,
      this.until,
      this.strikes,
      this.probe,
      version,
    );
  }

  /** When runs may start again: when the limit resets, or once the run let through has not met it for a while. */
  get opensAt(): Date {
    return this.probe
      ? new Date(this.probe.at.getTime() + PROBE_GRACE_MS)
      : this.until;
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

  probedBy(runId: RunId, now: Date): UsageLimitHold {
    if (!this.letsAProbeAt(now)) {
      return this;
    }

    return new UsageLimitHold(
      this.workspaceId,
      this.harness,
      this.since,
      this.until,
      this.strikes,
      { runId, at: now },
      this.version,
    );
  }
}
