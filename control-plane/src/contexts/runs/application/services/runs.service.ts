import type { RunOrderContract } from '@runs/application/contracts/run-order.contract';
import type { RunToolChangeShape } from '@runs/application/contracts/run-spec.contract';
import { RunSpecMapper } from '@runs/application/mappers/run-spec.mapper';
import type { ContentHashPort } from '@runs/application/ports/content-hash.port';
import type {
  QueuedRunCancellation,
  ResumedBecause,
  RunResumption,
  RunCancellation,
  RunEnqueueing,
  RunLease,
  RunsPort,
  StopRequest,
} from '@runs/application/ports/runs.port';
import { canonicalOrder } from '@runs/application/services/canonical-order';
import type { HeldHarnessKeys } from '@runs/application/services/held-harness-keys.service';
import type { QueuedRunStores } from '@runs/application/services/queued-run-stores.service';
import { Run } from '@runs/domain/aggregates/run.aggregate';
import { InvalidRunOrderError } from '@runs/domain/exceptions/invalid-run-order.error';
import { InvalidRunSpecError } from '@runs/domain/exceptions/invalid-run-spec.error';
import { RunAlreadyExistsError } from '@runs/domain/exceptions/run-already-exists.error';
import { RunVersionConflictError } from '@runs/domain/exceptions/run-version-conflict.error';
import { UnknownRunError } from '@runs/domain/exceptions/unknown-run.error';
import type { RunRepository } from '@runs/domain/repositories/run.repository';
import { RunAttempt } from '@runs/domain/value-objects/run-attempt.vo';
import { RunExtensions } from '@runs/domain/value-objects/run-extensions.vo';
import { RunPolicy } from '@runs/domain/value-objects/run-policy.vo';
import { RunPriority } from '@runs/domain/value-objects/run-priority.vo';
import { RunRequester } from '@runs/domain/value-objects/run-requester.vo';
import type { RunCheckout } from '@runs/domain/value-objects/run-spec.vo';
import { RunTags } from '@runs/domain/value-objects/run-tags.vo';
import { WorkingCopyArchiveId } from '@runs/domain/value-objects/working-copy-archive-id.vo';
import {
  RunWorkingCopy,
  WorkingCopyKey,
} from '@runs/domain/value-objects/working-copy-key.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { RunnerImage } from '@shared-kernel/domain/value-objects/runner-image.vo';
import { RunnerPlacement } from '@shared-kernel/domain/value-objects/runner-placement.vo';
import type { SecretName } from '@shared-kernel/domain/value-objects/secret-name.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkingCopyRequirement } from '@shared-kernel/domain/value-objects/working-copy-requirement.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

const SAVE_ATTEMPTS = 3;

const ENQUEUED: RunEnqueueing = { outcome: 'enqueued' };

export class Runs implements RunsPort {
  constructor(
    private readonly runs: RunRepository,
    private readonly hash: ContentHashPort,
    private readonly clock: ClockPort,
    private readonly harnessKeys: HeldHarnessKeys,
    private readonly stores: QueuedRunStores,
  ) {}

  async enqueue(order: RunOrderContract): Promise<RunEnqueueing> {
    const fingerprint = this.hash.sha256(canonicalOrder(order));
    const id = RunId.of(order.runId);
    const known = await this.orderedBefore(id, fingerprint);

    if (known) {
      return this.storeChecked(known);
    }

    const queued = this.queued(
      order,
      fingerprint,
      await this.harnessKeys.of(
        WorkspaceId.of(order.workspaceId),
        HarnessId.of(order.harness),
      ),
    );

    if (!(queued instanceof Run)) {
      return queued;
    }

    try {
      await this.runs.add(queued);
    } catch (error) {
      const added =
        error instanceof RunAlreadyExistsError
          ? await this.orderedBefore(id, fingerprint)
          : null;

      if (!added) {
        throw error;
      }

      return this.storeChecked(added);
    }

    return this.storeChecked(queued);
  }

  private async storeChecked(run: Run): Promise<RunEnqueueing> {
    await this.stores.enqueued(run);

    return ENQUEUED;
  }

  private queued(
    order: RunOrderContract,
    fingerprint: string,
    harnessKeys: readonly SecretName[],
  ): Run | RunEnqueueing {
    try {
      return Run.enqueue({
        id: RunId.of(order.runId),
        workspaceId: WorkspaceId.of(order.workspaceId),
        harness: HarnessId.of(order.harness),
        priority: RunPriority.of(order.priority),
        requester: RunRequester.of({
          ...order.requester,
          team: nonEmpty(order.requester.team)
            ? TeamId.of(order.requester.team)
            : null,
        }),
        policy: RunPolicy.of(order.policy),
        workingCopy: order.workingCopy
          ? RunWorkingCopy.of({
              key: WorkingCopyKey.parse(order.workingCopy.key),
              rejoinable: order.workingCopy.rejoinable,
              restores: order.workingCopy.restores,
            })
          : null,
        restore: order.restore
          ? WorkingCopyArchiveId.of(order.restore.archive)
          : null,
        extensions: RunExtensions.of(order.extensions),
        tags: RunTags.of(order.tags),
        line: order.line === null ? null : LineId.of(order.line),
        storeFollows: order.placement.storeFollows,
        placement: RunnerPlacement.ofLabelGroups(
          order.placement.labelGroups,
          nonEmpty(order.placement.image)
            ? RunnerImage.of(order.placement.image)
            : null,
        ).keeping(
          WorkingCopyRequirement.fromParts(order.placement.workingCopies),
        ),
        spec: RunSpecMapper.received(order.spec).wearingHarnessKeys(
          harnessKeys,
        ),
        orderFingerprint: fingerprint,
        refusal: order.refusal,
        now: this.clock.now(),
      });
    } catch (error) {
      if (
        error instanceof InvalidRunOrderError ||
        error instanceof InvalidRunSpecError
      ) {
        return { outcome: 'refused', reason: error.message };
      }

      throw error;
    }
  }

  private async orderedBefore(
    id: RunId,
    fingerprint: string,
  ): Promise<Run | null> {
    const known = await this.runs.findById(id);

    return known ? known.reordered(fingerprint) : null;
  }

  async requestStop(runId: RunId): Promise<StopRequest> {
    const stopped = await this.changed(runId, (run) =>
      run.requestStop(this.clock.now()),
    );

    if (!stopped) {
      throw new UnknownRunError(`Run ${runId.value} not found.`);
    }

    return {
      pendingTurn: stopped.turnAt(stopped.attempt)?.pending
        ? stopped.attempt.number
        : null,
    };
  }

  async keep(runId: RunId, attempt: number): Promise<void> {
    await this.changed(runId, (run) =>
      run.keep(RunAttempt.reported(runId, attempt), this.clock.now()),
    );
  }

  async resume(
    runId: RunId,
    attempt: number | null,
    because: ResumedBecause,
    checkouts: readonly RunCheckout[],
    tools: RunToolChangeShape,
    pullRequestOpened: boolean,
  ): Promise<RunResumption> {
    const toolChange = RunSpecMapper.toolChange(tools);
    const harnessKeys = await this.harnessKeysNowOf(runId);
    const decided = await this.decided(runId, (run) => {
      const resumed = run
        .resumed(
          attempt === null ? null : RunAttempt.reported(runId, attempt),
          because,
          checkouts,
          this.clock.now(),
          toolChange,
          pullRequestOpened,
        )
        .wearingHarnessKeys(harnessKeys);

      return {
        run: resumed,
        resumption:
          resumed === run || resumed.state !== 'queued'
            ? ('not-resumed' as const)
            : resumed.spec.serves(toolChange)
              ? ('resumed' as const)
              : ('resumed-with-its-tools' as const),
      };
    });

    return decided?.resumption ?? 'not-resumed';
  }

  private async harnessKeysNowOf(runId: RunId): Promise<readonly SecretName[]> {
    const run = await this.runs.findById(runId);

    return run ? this.harnessKeys.of(run.workspaceId, run.harness) : [];
  }

  async finish(runId: RunId, attempt: number): Promise<void> {
    await this.changed(runId, (run) =>
      run.finished(RunAttempt.reported(runId, attempt)),
    );
  }

  private async changed(
    runId: RunId,
    change: (run: Run) => Run,
  ): Promise<Run | null> {
    const changed = await this.decided(runId, (run) => ({ run: change(run) }));

    return changed?.run ?? null;
  }

  private async decided<T extends { readonly run: Run }>(
    runId: RunId,
    decide: (run: Run) => T,
  ): Promise<T | null> {
    for (let attempt = 1; ; attempt++) {
      const run = await this.runs.findById(runId);

      if (!run) {
        return null;
      }

      const decision = decide(run);

      if (decision.run === run) {
        return decision;
      }

      try {
        await this.runs.save(decision.run);
        return decision;
      } catch (error) {
        if (
          !(error instanceof RunVersionConflictError) ||
          attempt >= SAVE_ATTEMPTS
        ) {
          throw error;
        }
      }
    }
  }

  async cancel(runId: RunId, reason: string): Promise<RunCancellation> {
    const cancelled = await this.decided(runId, (run) =>
      run.cancel(reason, this.clock.now()),
    );

    return cancelled
      ? { was: cancelled.was, started: cancelled.started }
      : { was: 'unknown', started: false };
  }

  async cancelIfQueued(
    runId: RunId,
    reason: string,
  ): Promise<QueuedRunCancellation> {
    const cancelled = await this.decided(runId, (run) =>
      run.cancelledIfQueued(reason, this.clock.now()),
    );

    if (!cancelled) {
      return { outcome: 'unknown' };
    }

    return cancelled.outcome === 'cancelled'
      ? { outcome: 'cancelled', started: cancelled.started }
      : { outcome: cancelled.outcome };
  }

  async askedAPerson(lease: RunLease): Promise<void> {
    const run = await this.runs.findById(lease.runId);

    if (!run) {
      throw new UnknownRunError(`Run ${lease.runId.value} is not leased.`);
    }

    const asked = run.askedAPersonBy(lease.runner);

    if (asked !== run) {
      await this.runs.save(asked);
    }
  }
}
