import type { CompleteRunCommand } from '@runs/application/commands/runner.commands';
import type { HarnessFailuresPort } from '@runs/application/ports/harness-failures.port';
import type { PrepareFailuresPort } from '@runs/application/ports/prepare-failures.port';
import type { RunFileFacts } from '@runs/application/ports/run-files.port';
import type { EgressSecretFetches } from '@runs/application/services/egress-secret-fetches.service';
import type { HarnessHolds } from '@runs/application/services/harness-holds.service';
import type { HeldHarnessKeys } from '@runs/application/services/held-harness-keys.service';
import type { RunFileSources } from '@runs/application/services/run-file-sources.service';
import type { Run } from '@runs/domain/aggregates/run.aggregate';
import { RunVersionConflictError } from '@runs/domain/exceptions/run-version-conflict.error';
import { UnknownRunError } from '@runs/domain/exceptions/unknown-run.error';
import type { RunRepository } from '@runs/domain/repositories/run.repository';
import { HandedOverFile } from '@runs/domain/value-objects/handed-over-file.vo';
import { HandoverReport } from '@runs/domain/value-objects/handover-report.vo';
import { Handover } from '@runs/domain/value-objects/handover.vo';
import { HarnessSession } from '@runs/domain/value-objects/harness-session.vo';
import { RunCompletion } from '@runs/domain/value-objects/run-completion.vo';
import type { RunOutcome } from '@runs/domain/value-objects/run-outcome.vo';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { CheckoutHead } from '@shared-kernel/domain/value-objects/checkout-head.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';

const ATTEMPTS = 3;

export class CompleteRunHandler implements CommandHandlerPort<
  CompleteRunCommand,
  void
> {
  constructor(
    private readonly runs: RunRepository,
    private readonly transaction: TransactionPort,
    private readonly clock: ClockPort,
    private readonly files: RunFileSources,
    private readonly harnessFailures: HarnessFailuresPort,
    private readonly prepareFailures: PrepareFailuresPort,
    private readonly holds: HarnessHolds,
    private readonly harnessKeys: HeldHarnessKeys,
    private readonly fetches: EgressSecretFetches,
  ) {}

  async execute(command: CompleteRunCommand): Promise<void> {
    try {
      const runId = RunId.of(command.runId);
      const runnerId = RunnerId.of(command.runnerId);

      const completion = RunCompletion.of({
        outcome: command.outcome,
        exitCode: command.exitCode,
        message: command.message,
        handover: command.handover,
        sessionId: command.sessionId,
        heads: command.heads,
        usageLimited:
          nonEmpty(command.message) &&
          this.harnessFailures.showsAUsageLimit(command.message),
        credentialRejected:
          nonEmpty(command.message) &&
          this.harnessFailures.showsARejectedCredential(command.message),
        refusedByEgress:
          nonEmpty(command.message) &&
          this.harnessFailures.showsARefusalByEgress(command.message),
        unfetched:
          nonEmpty(command.message) &&
          this.prepareFailures.showsAPassingFetchFailure(command.message),
      });

      if (completion.timedOut) {
        await this.changed(runId, (run) =>
          run.timedOut(runnerId, this.clock.now()),
        );
        return;
      }

      const run = await this.found(runId);
      const outcome = completion.turnOutcome(
        completion.mayLackItsSecrets &&
          (await this.refusedItsSecrets(run, runnerId)),
      );
      const files = outcome.handsOver
        ? await this.handedOverBy(run, command.handover?.attachments ?? [])
        : [];
      const report = HandoverReport.of({
        handover: command.handover
          ? Handover.of({
              next: command.handover.next,
              note: command.handover.note,
              suggest: command.handover.suggest,
              attachments: files.map((each) => HandedOverFile.of(each)),
            })
          : null,
        session: nonEmpty(command.sessionId)
          ? HarnessSession.of(command.sessionId)
          : null,
        heads: command.heads.map((each) => CheckoutHead.of(each)),
      });

      const retryProbe =
        outcome.failure?.code === 'usage-limited' ||
        outcome.failure?.code === 'credential-rejected' ||
        outcome.failure?.code === 'secrets-not-allowed'
          ? await this.holds.isRetryProbe(run)
          : false;
      const workspaceHoldsKey =
        outcome.failure?.code === 'credential-rejected' &&
        (await this.harnessKeys.of(run.workspaceId, run.harness)).length > 0;
      const reported = await this.changed(runId, (current) =>
        current.reportTurn(
          runnerId,
          outcome,
          report,
          this.clock.now(),
          retryProbe,
          workspaceHoldsKey,
        ),
      );

      await this.holdAfter(
        reported,
        runnerId,
        outcome,
        command.message ?? null,
        workspaceHoldsKey,
      );

      if (reported.takesFilesAtCompletion && files.length > 0) {
        await this.files.take(reported, files);
      }
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }

  // Once the completion is saved, so that a retried save places no second hold: a usage limit or a rejected credential holds the harness, and a run let through that ended past it lifts the hold (R11-P3-4, R11-P3-14). One whose agent never exited shows nothing, so the next run is let through: its setup failed, it was stopped before its agent started, or its agent could not start. A crash in the middle of a turn looks the same and lets only the next run through too, which is the safe side.
  private async holdAfter(
    run: Run,
    by: RunnerId,
    outcome: RunOutcome,
    message: string | null,
    workspaceHoldsKey: boolean,
  ): Promise<void> {
    const now = this.clock.now();

    const code = outcome.failure?.code;

    if (code === 'usage-limited') {
      await this.holds.struck(
        run,
        'usage-limit',
        this.harnessFailures.usageLimitResetIn(message ?? '', now),
        now,
      );
      return;
    }
    if (code === 'credential-rejected') {
      // A key every run of the harness shares holds the harness; a runner's own key, where the workspace holds one, fails its run alone (R11-P2-129).
      await (run.usedItsOwnKey(workspaceHoldsKey)
        ? this.holds.unprobedBy(run, by, now)
        : this.holds.struck(run, 'rejected-credential', null, now));
      return;
    }

    // Egress refused the run its key, so the run shows nothing about the hold.
    if (outcome.agentNeverExited || code === 'secrets-not-allowed') {
      await this.holds.unprobedBy(run, by, now);
      return;
    }

    await this.holds.ranPast(run, now);
  }

  // The message of the harness only shows that this may be so. What the operator lets the runner do now decides it.
  private async refusedItsSecrets(run: Run, by: RunnerId): Promise<boolean> {
    const leased = await this.fetches.leasedBy(
      run.id,
      by,
      run.workspaceId.value,
    );

    return leased !== null && !(await this.fetches.mayInjectFor(leased, by));
  }

  private async handedOverBy(
    run: Run,
    ids: readonly string[],
  ): Promise<readonly RunFileFacts[]> {
    if (ids.length === 0 || !run.handsOverFiles) {
      return [];
    }

    return this.files.uploadedBy(run, ids);
  }

  private async found(runId: RunId): Promise<Run> {
    const run = await this.runs.findById(runId);

    if (!run) {
      throw new UnknownRunError(`Run ${runId.value} not found.`);
    }

    return run;
  }

  private async changed(runId: RunId, change: (run: Run) => Run): Promise<Run> {
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.transaction.inTransaction(async () => {
          const changed = change(await this.found(runId));

          await this.runs.save(changed);

          return changed;
        });
      } catch (error) {
        if (
          !(error instanceof RunVersionConflictError) ||
          attempt >= ATTEMPTS
        ) {
          throw error;
        }
      }
    }
  }
}
