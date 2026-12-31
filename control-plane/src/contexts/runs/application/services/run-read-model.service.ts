import { githubUnansweredFetch } from '@runs/application/contracts/github-unanswered-fetch.contract';
import type {
  HarnessHoldFact,
  HeldHarnessesPort,
} from '@runs/application/ports/held-harnesses.port';
import type {
  QueuedWaitFact,
  QueuedWaitsPort,
} from '@runs/application/ports/queued-waits.port';
import type { RunArchivesPort } from '@runs/application/ports/run-archives.port';
import type {
  QueuedRun,
  RunFactsReaderPort,
} from '@runs/application/ports/run-facts-reader.port';
import type {
  RunFacts as RunFactsDto,
  RunFactsPort,
  RunTurnFact,
} from '@runs/application/ports/run-facts.port';
import type {
  LeasedRunFacts,
  RunLeasesPort,
} from '@runs/application/ports/run-leases.port';
import type {
  RunProgressFacts,
  RunProgressPort,
} from '@runs/application/ports/run-progress.port';
import type {
  RunTurnsPort,
  TurnFacts,
  TurnsCursor,
} from '@runs/application/ports/run-turns.port';
import type { TeamRunsPort } from '@runs/application/ports/team-runs.port';
import type { WorkingCopyHandoffsPort } from '@runs/application/ports/working-copy-handoffs.port';
import { runOutcomeText } from '@runs/application/rendering/run-outcome.text';
import type { HarnessHold } from '@runs/domain/aggregates/harness-hold.aggregate';
import type { Run } from '@runs/domain/aggregates/run.aggregate';
import { UnknownRunError } from '@runs/domain/exceptions/unknown-run.error';
import type { HarnessHoldRepository } from '@runs/domain/repositories/harness-hold.repository';
import { RunAttempt } from '@runs/domain/value-objects/run-attempt.vo';
import { RequesterOwner } from '@runs/domain/value-objects/run-requester.vo';
import {
  isWorking,
  resumable,
  progressOf as runProgressOf,
} from '@runs/domain/value-objects/run-state';
import {
  currentWait,
  type RunWait,
  waitsItsTurn,
} from '@runs/domain/value-objects/run-waiting';
import type { WorkingCopyArchiveId } from '@runs/domain/value-objects/working-copy-archive-id.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import { firstOf } from '@shared-kernel/domain/item-at';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkingCopyRequirement } from '@shared-kernel/domain/value-objects/working-copy-requirement.vo';

const factsOf = (
  run: Run,
  restoredFrom: (
    archive: WorkingCopyArchiveId,
  ) => WorkingCopyRequirement | null,
  wait: RunWait | null,
): RunFactsDto => {
  const startedFrom = run.startedFrom;

  return {
    runId: run.id,
    workspaceId: run.workspaceId,
    state: run.state,
    ended: run.hasEnded,
    attempt: run.attempt.number,
    stopRequested: run.stopRequested,
    turn: run.turn?.state ?? null,
    suspendedAt: run.turn?.suspendedAt ?? null,
    ...progressFactsOf(run),
    claimedBy: run.claimedBy,
    harness: run.harness,
    requester: run.requester.parts,
    policy: run.policy.parts,
    team: run.team,
    line: run.line,
    checkouts: run.spec.checkoutFolders,
    check: run.spec.check,
    setups: run.spec.checkoutSetups,
    placement: run.placement,
    queuedAt: run.queuedAt,
    startedAt: run.startedAt,
    endedAt: run.endedAt,
    spent: {
      queuedMs: run.spent.queuedMs,
      runningMs: run.spent.runningMs,
      firstStartedAt: run.spent.firstStartedAt,
    },
    started: run.hasStarted,
    askedAPerson: run.askedAPerson,
    failed: run.outcome?.failed ?? false,
    stopped: run.outcome?.stopped ?? false,
    failure: run.endFailure,
    exitCode: run.outcome?.exitCode.value ?? null,
    image: run.ranIn?.value ?? null,
    ranOn: run.ranOn?.parts ?? null,
    waiting: wait,
    startedFrom: startedFrom && {
      archiveId: startedFrom.archive?.value ?? null,
      archiveRestoredFrom: startedFrom.archive
        ? restoredFrom(startedFrom.archive)
        : null,
      attempt: startedFrom.attempt,
      at: startedFrom.at,
      checkouts: startedFrom.checkouts.map((each) => each.parts),
    },
    endHeads: run.endHeads.map((each) => each.parts),
    endHeadsAttempt: run.endHeadsAttempt,
  };
};

const progressFactsOf = (run: Run) => ({
  progress: runProgressOf(run.stage),
  resumable: resumable(run.stage),
  working: isWorking(run.stage),
});

const progressOf = (run: Run, wait: RunWait | null): RunProgressFacts => ({
  runId: run.id,
  state: run.state,
  stopRequested: run.stopRequested,
  turn: run.turn?.state ?? null,
  ...progressFactsOf(run),
  suspendedAt: run.turn?.suspendedAt ?? null,
  queuedAt: run.queuedAt,
  waiting: wait,
});

const leasedOf = (
  run: Run,
  runner: RunnerId,
  stored: ReadonlyMap<string, WorkingCopyRequirement>,
): LeasedRunFacts => {
  const { manifest, catalog } = run.spec.value;

  return {
    ...factsOf(run, (archive) => stored.get(archive.value) ?? null, null),
    claimedBy: runner,
    manifest: (manifest ?? []).map((each) => each.name),
    pins: catalog ?? [],
  };
};

const turnFactsOf = (run: Run): TurnFacts | null => {
  const turn = run.turnAt(run.attempt);

  return turn && run.outcome
    ? {
        runId: run.id,
        workspaceId: run.workspaceId,
        attempt: run.attempt.number,
        turn: turn.state,
        outcome: {
          exitCode: run.outcome.exitCode.value,
          failure: run.outcome.failure?.code ?? null,
          message: runOutcomeText(run.outcome),
          githubUnanswered: githubUnansweredFetch(run.outcome),
          stopped: run.outcome.stopped,
        },
        handover: turn.report.handover && {
          next: turn.report.handover.next,
          note: turn.report.handover.note,
          suggest: turn.report.handover.suggest,
          files: turn.report.handover.attachments.map((each) => ({
            id: each.id,
            name: each.name,
            contentType: each.contentType,
            size: each.size,
          })),
        },
        session: turn.report.session?.value ?? null,
        reportedBy: turn.reportedBy,
        suspendedAt: turn.suspendedAt,
        stopRequested: run.stopRequested,
      }
    : null;
};

// What a harness hold is looked up by.
type HeldBy = Pick<QueuedRun, 'workspaceId' | 'harness'>;

const queuedAmong = (runs: readonly Run[]): readonly QueuedRun[] =>
  runs
    .filter((run) => run.state === 'queued')
    .map((run) => ({
      id: run.id,
      workspaceId: run.workspaceId,
      harness: run.harness,
      queuedAt: run.queuedAt,
      reserved: run.reservation !== null,
      provisioning: run.provisioning,
    }));

const queuedWaitOf = (wait: RunWait): QueuedWaitFact => {
  const { reason } = wait;

  return waitsItsTurn(reason)
    ? { ...wait, reason, itsTurn: true }
    : { ...wait, reason, itsTurn: false };
};

export class RunReadModel
  implements
    RunFactsPort,
    QueuedWaitsPort,
    RunLeasesPort,
    RunTurnsPort,
    RunProgressPort,
    RunArchivesPort,
    TeamRunsPort,
    HeldHarnessesPort,
    WorkingCopyHandoffsPort
{
  constructor(
    private readonly reader: RunFactsReaderPort,
    private readonly holds: HarnessHoldRepository,
    private readonly clock: ClockPort,
  ) {}

  async of(runIds: readonly RunId[]): Promise<readonly RunFactsDto[]> {
    const found = await this.found(runIds);
    const stored = await this.storedArchives(found);
    const waits = await this.waitsOfQueued(queuedAmong(found));

    return found.map((run) =>
      factsOf(
        run,
        (archive) => stored.get(archive.value) ?? null,
        waits.get(run.id.value) ?? null,
      ),
    );
  }

  async waitsOf(runIds: readonly RunId[]): Promise<readonly QueuedWaitFact[]> {
    const waits = await this.waitsOfQueued(await this.reader.queued(runIds));

    return [...waits.values()].map(queuedWaitOf);
  }

  async heldFor(
    runIds: readonly RunId[],
  ): Promise<ReadonlyMap<string, HarnessHoldFact>> {
    const found = await this.found(runIds);
    const holding = await this.holdingFor(found);

    return new Map(
      found.flatMap((run) => {
        const hold = holding(run);

        return hold
          ? [
              [
                run.id.value,
                { cause: hold.cause, until: hold.opensAt },
              ] as const,
            ]
          : [];
      }),
    );
  }

  // The hold that keeps the harness of a run from starting now, if one does.
  private async holdingFor(
    runs: readonly HeldBy[],
  ): Promise<(run: HeldBy) => HarnessHold | undefined> {
    if (runs.length === 0) {
      return () => undefined;
    }

    const now = this.clock.now();
    const holding = (
      await this.holds.in(runs.map((run) => run.workspaceId))
    ).filter((hold) => hold.holdsAt(now));

    return (run) =>
      holding.find(
        (each) =>
          each.workspaceId.equals(run.workspaceId) &&
          each.harness.equals(run.harness),
      );
  }

  // Only a queued run waits, so the others need no read.
  private async waitsOfQueued(
    queued: readonly QueuedRun[],
  ): Promise<ReadonlyMap<string, RunWait>> {
    if (queued.length === 0) {
      return new Map();
    }

    const noted = new Map(
      (await this.reader.waits(queued.map((run) => run.id))).map((each) => [
        each.runId.value,
        each,
      ]),
    );
    const holding = await this.holdingFor(queued);
    const now = this.clock.now();

    return new Map(
      queued.flatMap((run) => {
        const hold = holding(run);
        const wait = currentWait(
          {
            state: 'queued',
            queuedAt: run.queuedAt,
            reserved: run.reserved,
            harness: run.harness,
            provisioning: run.provisioning,
          },
          now,
          noted.get(run.id.value) ?? null,
          hold
            ? {
                harness: hold.harness,
                cause: hold.cause,
                since: hold.since,
                until: hold.opensAt,
              }
            : null,
        );

        return wait ? [[run.id.value, wait] as const] : [];
      }),
    );
  }

  async leftWorkingCopyOf(runId: RunId): Promise<RunId | null> {
    const run = await this.one(runId);
    const key = run?.workingCopyKey;
    const began = run?.startedFrom?.at;

    return run && key && began
      ? this.reader.lastToLeave(run.workspaceId, key, began, run.id)
      : null;
  }

  newestCompletedOfTeam(team: TeamId, owner: string): Promise<RunId | null> {
    return this.reader.newestCompletedOfTeam(team, owner);
  }

  async restorableFor(runId: RunId): Promise<string | null> {
    const run = await this.one(runId);

    if (!run) {
      return null;
    }

    const newest = await this.reader.newestArchiveOf(run.id);

    if (newest?.isAvailableIn(run.workspaceId)) {
      return newest.id.value;
    }

    const startedFrom = run.startedFrom?.archive;

    return startedFrom &&
      (await this.storedArchives([run])).has(startedFrom.value)
      ? startedFrom.value
      : null;
  }

  async progressOf(
    runIds: readonly RunId[],
  ): Promise<readonly RunProgressFacts[]> {
    const found = await this.found(runIds);
    const waits = await this.waitsOfQueued(queuedAmong(found));

    return found.map((run) => progressOf(run, waits.get(run.id.value) ?? null));
  }

  private async found(runIds: readonly RunId[]): Promise<readonly Run[]> {
    const byId = new Map(
      (await this.reader.runs(runIds)).map((run) => [run.id.value, run]),
    );

    return [...new Set(runIds.map((id) => id.value))].flatMap((id) => {
      const run = byId.get(id);

      return run ? [run] : [];
    });
  }

  private async storedArchives(
    runs: readonly Run[],
  ): Promise<ReadonlyMap<string, WorkingCopyRequirement>> {
    const started = runs.flatMap((run) =>
      run.startedFrom?.archive
        ? [{ archive: run.startedFrom.archive, workspaceId: run.workspaceId }]
        : [],
    );
    const archives = new Map(
      (await this.reader.archives(started.map((each) => each.archive))).map(
        (archive) => [archive.id.value, archive],
      ),
    );

    return new Map(
      started.flatMap(({ archive, workspaceId }) => {
        const found = archives.get(archive.value);

        return found?.isAvailableIn(workspaceId)
          ? [[archive.value, found.location.restoredFrom] as const]
          : [];
      }),
    );
  }

  async leasedBy(
    runId: RunId,
    runner: RunnerId,
  ): Promise<LeasedRunFacts | null> {
    const run = await this.one(runId);

    return run?.isLeasedBy(runner)
      ? leasedOf(run, runner, await this.storedArchives([run]))
      : null;
  }

  async leaseOf(runId: RunId, runner: RunnerId): Promise<LeasedRunFacts> {
    const run = await this.lookedUp(runId);

    run.assertLeasedBy(runner);

    return leasedOf(run, runner, await this.storedArchives([run]));
  }

  async isStillOn(
    runId: RunId,
    attempt: number,
    runner: RunnerId,
  ): Promise<boolean> {
    const run = await this.one(runId);

    return run?.isStillOn(RunAttempt.of(runId, attempt), runner) ?? false;
  }

  async claimedBy(runId: RunId, runner: RunnerId): Promise<boolean> {
    return (await this.one(runId))?.wasClaimedBy(runner) ?? false;
  }

  async turnOf(runId: RunId, attempt: number): Promise<TurnFacts | null> {
    const run = await this.one(runId);
    const numbered = run?.attemptNumbered(attempt);

    return run && numbered && run.turnAt(numbered) ? turnFactsOf(run) : null;
  }

  async olderThan(
    owner: string,
    turn: RunTurnFact,
    before: Date,
    after: TurnsCursor | null,
    max: number,
  ): Promise<readonly TurnFacts[]> {
    const runs = await this.reader.turnsSuspendedBefore(
      RequesterOwner.of(owner),
      turn,
      before,
      after && { suspendedAt: after.suspendedAt, id: after.runId },
      max,
    );

    return runs.flatMap((run) => {
      const facts = turnFactsOf(run);

      return facts ? [facts] : [];
    });
  }

  private async one(runId: RunId): Promise<Run | null> {
    return firstOf(await this.reader.runs([runId])) ?? null;
  }

  private async lookedUp(runId: RunId): Promise<Run> {
    const run = await this.one(runId);

    if (!run) {
      throw new UnknownRunError(`Run ${runId.value} not found.`);
    }

    return run;
  }
}
