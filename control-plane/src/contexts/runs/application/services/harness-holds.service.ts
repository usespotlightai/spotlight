import type { HarnessLaunchPort } from '@runs/application/ports/harness-launch.port';
import { HarnessHold } from '@runs/domain/aggregates/harness-hold.aggregate';
import { HarnessHoldVersionConflictError } from '@runs/domain/exceptions/harness-hold-version-conflict.error';
import type { HarnessHoldRepository } from '@runs/domain/repositories/harness-hold.repository';
import type { HoldCause } from '@runs/domain/value-objects/hold-cause';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

const ATTEMPTS = 3;

interface HarnessedRun {
  readonly id: RunId;
  readonly workspaceId: WorkspaceId;
  readonly harness: HarnessId;
}

// Many runs meet a limit or a rejected credential at once; when another of them changed the hold first, the change is made again on what it saved, a few times at most.
export class HarnessHolds {
  constructor(
    private readonly holds: HarnessHoldRepository,
    private readonly launch: HarnessLaunchPort,
    private readonly clock: ClockPort,
  ) {}

  struck(
    run: HarnessedRun,
    cause: HoldCause,
    resetsAt: Date | null,
    now: Date,
  ): Promise<void> {
    return this.changed(run, (found) =>
      found
        ? found.struck(cause, resetsAt, now, run.id)
        : HarnessHold.placed({
            workspaceId: run.workspaceId,
            harness: run.harness,
            cause,
            resetsAt,
            now,
          }),
    );
  }

  /** A person asked to try one harness again now, after they fixed the runner's credential or moved it to another account: its hold lets the next claim through, held for a usage limit too (R11-P3-14, R11-P3-91). */
  retriedIn(
    workspaceId: WorkspaceId,
    harness: HarnessId,
    now: Date,
  ): Promise<void> {
    return this.changedOn(workspaceId, harness, (found) =>
      found ? found.retried(now) : null,
    );
  }

  /** A workspace secret a harness takes as its key changed, so a credential it was held for may work now (R11-P3-14). */
  async keyChanged(
    workspaceId: WorkspaceId,
    key: string,
    now: Date,
  ): Promise<void> {
    const keyed = new Set(
      this.launch
        .catalogue()
        .filter((each) => each.harnessKeys.includes(key))
        .map((each) => each.id),
    );
    const held = (await this.holds.in([workspaceId])).filter((each) =>
      keyed.has(each.harness.value),
    );

    for (const hold of held) {
      await this.changedOn(workspaceId, hold.harness, (found) =>
        found ? found.keyChanged(now) : null,
      );
    }
  }

  /** Whether a person's retry let this run through, so that meeting the hold again costs it no attempt (R11-P3-91). */
  async isRetryProbe(run: HarnessedRun): Promise<boolean> {
    const found = await this.holds.find(run.workspaceId, run.harness);

    return found?.isRetryProbe(run.id) ?? false;
  }

  ranPast(run: HarnessedRun, now: Date): Promise<void> {
    return this.changed(run, (found) => found?.passedBy(run.id, now) ?? null);
  }

  unprobedBy(run: HarnessedRun, by: RunnerId | null, now: Date): Promise<void> {
    return this.changed(
      run,
      (found) => found?.unprobedBy(run.id, by, now) ?? null,
    );
  }

  /** Whether a hold on its harness lets this run be claimed now. The first claim once the hold expired takes the one run it lets through; a claim that loses that race is turned away. */
  async letsThrough(
    run: HarnessedRun,
    by: RunnerId,
    now: Date,
  ): Promise<boolean> {
    const found = await this.holds.find(run.workspaceId, run.harness);
    const admitted = found ? found.admit(run.id, now, by) : null;

    if (!found || admitted === found) {
      return true;
    }

    if (!admitted) {
      return false;
    }

    try {
      await this.holds.save(admitted);
      return true;
    } catch (error) {
      if (error instanceof HarnessHoldVersionConflictError) {
        return false;
      }
      throw error;
    }
  }

  /** The run let through left that runner without a turn, so it never showed whether the limit reset: the next claim is let through instead. It may be claimed and let through again by the time this is heard, and then keeps the others waiting. */
  async probeLeft(
    workspaceId: WorkspaceId,
    runId: RunId,
    by: RunnerId | null,
  ): Promise<void> {
    const probed = (await this.holds.in([workspaceId])).find((each) =>
      each.probedBy(runId),
    );

    if (probed) {
      await this.unprobedBy(
        { id: runId, workspaceId, harness: probed.harness },
        by,
        this.clock.now(),
      );
    }
  }

  private changed(
    run: HarnessedRun,
    change: (found: HarnessHold | null) => HarnessHold | null,
  ): Promise<void> {
    return this.changedOn(run.workspaceId, run.harness, change);
  }

  private async changedOn(
    workspaceId: WorkspaceId,
    harness: HarnessId,
    change: (found: HarnessHold | null) => HarnessHold | null,
  ): Promise<void> {
    for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
      const found = await this.holds.find(workspaceId, harness);
      const changed = change(found);

      if (changed === null || changed === found) {
        return;
      }

      try {
        await this.holds.save(changed);
        return;
      } catch (error) {
        if (!(error instanceof HarnessHoldVersionConflictError)) {
          throw error;
        }
      }
    }
  }
}
