import type { WorkingCopyStoreContract } from '@runners/application/contracts/working-copy-store.contract';
import type { RunnerAuthenticatorPort } from '@runners/application/ports/runner-authenticator.port';
import type {
  RegisteredClaimant,
  RunnerClaimantsPort,
} from '@runners/application/ports/runner-claimants.port';
import type { RunnersPort } from '@runners/application/ports/runners.port';
import type {
  SandboxesPort,
  SandboxForRun,
  SandboxTakingRuns,
  StartedSandbox,
  WarmStart,
  StartedWarmSandbox,
} from '@runners/application/ports/sandboxes.port';
import type { WarmSlotsPort } from '@runners/application/ports/warm-slots.port';
import type { ClaimHostWorkCommand } from '@runs/application/commands/runner.commands';
import type { HostClaimDto } from '@runs/application/dto/host.dto';
import type { ClaimedWorkDto } from '@runs/application/dto/run.dto';
import type { ReviewWorkPort } from '@runs/application/ports/review-work.port';
import type { SandboxHostsPort } from '@runs/application/ports/sandbox-hosts.port';
import type { ClaimGate } from '@runs/application/services/claim-gate.service';
import {
  claimedReviewWork,
  claimedRun,
} from '@runs/application/services/claimed-work';
import type { ClaimsTaken } from '@runs/application/services/claims-taken.service';
import type { LongPoll } from '@runs/application/services/long-poll';
import type { RunClaims } from '@runs/application/services/run-claims.service';
import type { RunnerUpdateMarks } from '@runs/application/services/runner-update-marks.service';
import type { Run } from '@runs/domain/aggregates/run.aggregate';
import type { RunRepository } from '@runs/domain/repositories/run.repository';
import type { WorkingCopyArchiveRepository } from '@runs/domain/repositories/working-copy-archive.repository';
import { ClaimOrder } from '@runs/domain/services/claim-order';
import type {
  Claimant,
  SandboxRouting,
} from '@runs/domain/value-objects/claimant';
import { RunnerSource } from '@runs/domain/value-objects/runner-source.vo';
import { WarmFingerprint } from '@runs/domain/value-objects/warm-fingerprint.vo';
import { WorkingCopyKey } from '@runs/domain/value-objects/working-copy-key.vo';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';
import {
  roomIn,
  workIn,
} from '@shared-kernel/application/ports/work-signals.port';
import { distinct } from '@shared-kernel/domain/distinct';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import { RunnerImage } from '@shared-kernel/domain/value-objects/runner-image.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

const CLAIM_WINDOW_MS = 60_000;

const ARCHIVED_PASSES = 3;

const sandboxForRun = (run: Run, host: string): SandboxForRun => ({
  workspaceId: run.workspaceId.value,
  key: run.workingCopyKey?.value ?? null,
  line: run.line?.value ?? null,
  lineFingerprint: run.lineFingerprint?.value ?? null,
  hostId: host,
  runId: run.id.value,
  attempt: run.attempt.number,
});

const claimantOf = (
  runner: RunnerId,
  registered: RegisteredClaimant,
  sandbox: SandboxRouting,
): Claimant => ({
  runner,
  workspaceId: registered.workspaceId,
  harnesses: registered.harnesses,
  offer: registered.offer,
  claims: 'any',
  source: registered.source && RunnerSource.of(registered.source),
  sandbox,
});

type Claimed =
  | {
      readonly kind: 'work';
      readonly work: ClaimedWorkDto;
      readonly sandboxId: string | null;
      readonly sandboxToken: string | null;
      readonly reused: boolean;
      readonly workingCopies: WorkingCopyStoreContract | null;
    }
  | {
      readonly kind: 'sandbox';
      readonly sandbox: StartedSandbox;
      readonly warm: WarmStart | null;
    };

export class ClaimHostWorkHandler implements CommandHandlerPort<
  ClaimHostWorkCommand,
  HostClaimDto
> {
  constructor(
    private readonly authenticator: RunnerAuthenticatorPort,
    private readonly runners: RunnersPort,
    private readonly claimants: RunnerClaimantsPort,
    private readonly runs: RunRepository,
    private readonly claims: RunClaims,
    private readonly reviewWork: ReviewWorkPort,
    private readonly clock: ClockPort,
    private readonly starting: ClaimGate,
    private readonly taken: ClaimsTaken,
    private readonly polls: LongPoll,
    private readonly sandboxes: SandboxesPort,
    private readonly sandboxHosts: SandboxHostsPort,
    private readonly archives: WorkingCopyArchiveRepository,
    private readonly warmSlots: WarmSlotsPort,
    private readonly runnerUpdates: RunnerUpdateMarks,
  ) {}

  async execute(command: ClaimHostWorkCommand): Promise<HostClaimDto> {
    try {
      const authenticated = await this.authenticator.authenticate(
        command.credential,
      );

      if (!authenticated) {
        return { outcome: 'unauthorized' };
      }

      const until = this.polls.deadline();
      const workspace = authenticated.workspaceId.value;
      const { sandbox } = command;
      const into = nonEmpty(sandbox)
        ? await this.polls.polled(
            () => this.sandboxes.takingRuns(sandbox, command.host),
            [workIn(workspace)],
            until,
          )
        : null;

      if (nonEmpty(sandbox) && !into) {
        return { outcome: 'nothing' };
      }

      const started = await this.polls.polled(
        async () => {
          const now = this.clock.now();
          const attempt = await this.runners.start(
            authenticated.source,
            command.host,
            command.image,
            now,
            new Date(now.getTime() + CLAIM_WINDOW_MS),
            into?.id ?? null,
          );

          return attempt.outcome === 'full' ? null : attempt;
        },
        [roomIn(workspace)],
        until,
      );

      if (!started) {
        return { outcome: 'nothing' };
      }

      if (started.outcome === 'host-outdated') {
        return started;
      }

      if (
        started.outcome === 'image-unreported' &&
        into?.workspaceId === workspace &&
        (await this.lostItsImage(command, into))
      ) {
        await this.replacedInNewImage(command, into, until);
        return { outcome: 'nothing' };
      }

      if (started.outcome !== 'started') {
        return started.outcome === 'host-unreported' ||
          started.outcome === 'image-unreported'
          ? { outcome: started.outcome }
          : { outcome: 'unauthorized' };
      }

      let claimed: Claimed | null = null;
      try {
        claimed = into
          ? await this.claimedInto(started.runnerId, command, into, until)
          : await this.claimed(started.runnerId, command.host, until);
      } finally {
        if (claimed?.kind !== 'work') {
          await this.runners.release(started.runnerId, this.clock.now());
        }
      }

      if (!claimed) {
        return { outcome: 'nothing' };
      }

      if (claimed.kind === 'sandbox') {
        return {
          outcome: 'sandbox',
          sandboxId: claimed.sandbox.id,
          sandboxToken: claimed.sandbox.token,
          allowedHosts: this.sandboxHosts.hosts(),
          workingCopies: claimed.sandbox.workingCopies,
          warm: claimed.warm,
        };
      }

      return {
        outcome: 'claimed',
        runnerId: started.runnerId.value,
        token: started.token,
        egressToken: started.egressToken,
        sandboxId: claimed.sandboxId,
        sandboxToken: claimed.sandboxToken,
        reused: claimed.reused,
        workingCopies: claimed.workingCopies,
        work: claimed.work,
      };
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }

  private async claimed(
    runner: RunnerId,
    host: string,
    until: Date,
  ): Promise<Claimed | null> {
    const registered = await this.claimants.registeredClaimantOf(
      runner,
      this.clock.now(),
    );

    if (!registered) {
      return null;
    }

    const found = await this.polls.polled<Claimed | 'requeued'>(
      async () => {
        const requested = await this.claimedForRequested(
          runner,
          registered,
          host,
          until,
        );

        if (requested !== null) {
          return requested;
        }

        const review = await this.claimReviewWork(registered, runner);

        if (review) {
          return review;
        }

        const run = await this.startedRun(
          claimantOf(
            runner,
            registered,
            await this.freshSandboxRouting(registered.workspaceId),
          ),
          host,
          until,
        );

        if (run !== null) {
          return run;
        }

        return this.startedWarm(registered, host);
      },
      [workIn(registered.workspaceId.value)],
      until,
    );

    return found === 'requeued' ? null : found;
  }

  private async claimReviewWork(
    registered: RegisteredClaimant,
    runner: RunnerId,
  ): Promise<Claimed | null> {
    const claimed = await this.reviewWork.claimNext(
      registered.workspaceId,
      runner,
      registered.offer,
      this.clock.now(),
    );

    if (!claimed) {
      return null;
    }

    await this.taken.reviewWork(claimed, runner);

    return {
      kind: 'work',
      work: claimedReviewWork(claimed),
      sandboxId: null,
      sandboxToken: null,
      reused: false,
      workingCopies: null,
    };
  }

  private async startedRun(
    claimant: Claimant,
    host: string,
    until: Date,
  ): Promise<Claimed | 'requeued' | null> {
    const claimed = await this.claims.next(claimant, this.clock.now());
    const start = claimed
      ? await this.starting.mayStart(claimed, claimant.runner, until)
      : null;

    if (start?.kind === 'requeued') {
      return 'requeued';
    }

    if (start?.kind !== 'starts') {
      return null;
    }

    const { run } = start;

    await this.taken.run(run, claimant.runner);

    const sandbox = await this.sandboxes
      .holdForRun(sandboxForRun(run, host), this.clock.now())
      .catch(async (error: unknown) => {
        await this.taken.dropRun(run, claimant.runner).catch(() => undefined);
        throw error;
      });

    if (!sandbox) {
      await this.taken.dropRun(run, claimant.runner);
      return 'requeued';
    }

    return {
      kind: 'work',
      work: claimedRun(run),
      sandboxId: sandbox.id,
      sandboxToken: sandbox.token,
      reused: false,
      workingCopies: sandbox.workingCopies,
    };
  }

  private async claimedForRequested(
    runner: RunnerId,
    registered: RegisteredClaimant,
    host: string,
    until: Date,
  ): Promise<Claimed | 'requeued' | null> {
    for (const requested of await this.sandboxes.requestedIn(
      registered.workspaceId.value,
    )) {
      const key = WorkingCopyKey.parse(requested.key);
      const newest = await this.runs.newestWithKey(registered.workspaceId, key);
      const claim = ClaimOrder.forRequested(newest, registered);

      if (claim === 'skip') {
        continue;
      }

      if (claim === 'run-of-its-key') {
        const run = await this.startedRun(
          claimantOf(runner, registered, { into: key }),
          host,
          until,
        );

        if (run !== null) {
          return run;
        }
      }

      const started = await this.sandboxes.startRequested(
        requested.id,
        host,
        this.clock.now(),
      );

      if (started) {
        return { kind: 'sandbox', sandbox: started, warm: null };
      }
    }

    return null;
  }

  private async freshSandboxRouting(
    workspaceId: WorkspaceId,
  ): Promise<SandboxRouting> {
    const held = await this.sandboxes.liveKeysIn(
      workspaceId.value,
      this.clock.now(),
    );
    const avoiding = held.map((each) => WorkingCopyKey.parse(each));
    const waiting = await this.waitingForWarm(workspaceId, avoiding);

    return { avoiding: [...avoiding, ...waiting] };
  }

  private async waitingForWarm(
    workspaceId: WorkspaceId,
    avoiding: readonly WorkingCopyKey[],
  ): Promise<readonly WorkingCopyKey[]> {
    const now = this.clock.now();
    const ready = (
      await this.sandboxes.readyWarmIn(workspaceId.value, now)
    ).map((each) => ({
      line: LineId.of(each.line),
      fingerprint: WarmFingerprint.of(each.fingerprint),
    }));

    if (ready.length === 0) {
      return [];
    }

    const lines = distinct(ready.map((each) => each.line));
    const queuedSince = ClaimOrder.warmWaitSince(now);
    const archived: WorkingCopyKey[] = [];
    let firstRuns = await this.runs.queuedFirstRuns(workspaceId, {
      lines,
      avoiding,
      queuedSince,
    });

    for (let pass = 0; pass < ARCHIVED_PASSES; pass++) {
      const found = await this.archives.completedKeysAmong(
        workspaceId,
        firstRuns.waiting.flatMap((each) =>
          each.workingCopyKey ? [each.workingCopyKey] : [],
        ),
      );

      if (found.length === 0) {
        break;
      }

      archived.push(...found);
      firstRuns = await this.runs.queuedFirstRuns(workspaceId, {
        lines,
        avoiding: [...avoiding, ...archived],
        queuedSince,
      });
    }

    return ClaimOrder.reservedForWarm({
      ready,
      firstRuns,
      archived,
      avoiding,
      now,
    });
  }

  private async startedWarm(
    registered: RegisteredClaimant,
    host: string,
  ): Promise<Claimed | null> {
    const requested = await this.sandboxes.requestedWarmIn(
      registered.workspaceId.value,
    );

    if (requested.length === 0) {
      return null;
    }

    const started = await this.warmSlots.startWarmIfRoomOn(
      host,
      this.clock.now(),
      () => this.firstStartedWarm(requested, registered, host),
    );

    return started
      ? { kind: 'sandbox', sandbox: started, warm: started.warm }
      : null;
  }

  private async firstStartedWarm(
    requested: readonly string[],
    registered: RegisteredClaimant,
    host: string,
  ): Promise<StartedWarmSandbox | null> {
    for (const each of requested) {
      const started = await this.sandboxes.startWarm(
        each,
        host,
        registered.offer,
        this.clock.now(),
      );

      if (started) {
        return started;
      }
    }

    return null;
  }

  private async claimedInto(
    runner: RunnerId,
    command: ClaimHostWorkCommand,
    into: SandboxTakingRuns,
    until: Date,
  ): Promise<Claimed | null> {
    const { host } = command;
    const registered = await this.claimants.registeredClaimantOf(
      runner,
      this.clock.now(),
    );

    if (!registered || registered.workspaceId.value !== into.workspaceId) {
      return null;
    }

    if ('warmFor' in into) {
      if (
        (await this.madeFromAnOlderImage(command)) ||
        (await this.lostItsImage(command, into))
      ) {
        await this.sandboxes.drain(into.id);
        return null;
      }

      return this.claimedIntoWarm(runner, registered, host, into, until);
    }

    const claimant = claimantOf(runner, registered, {
      into: WorkingCopyKey.parse(into.key),
    });

    const queued = await this.runs.queuedWithKey(
      registered.workspaceId,
      WorkingCopyKey.parse(into.key),
    );

    if (queued.some((each) => !ClaimOrder.fits(each, claimant))) {
      await this.sandboxes.drain(into.id);
      return null;
    }

    if (await this.madeFromAnOlderImage(command)) {
      await this.replacedOnceARunWaits(claimant, into, until);
      return null;
    }

    const found = await this.polls.polled<Run | 'requeued'>(
      async () => {
        const run = await this.claims.next(claimant, this.clock.now());
        const start = run
          ? await this.starting.mayStart(run, runner, until)
          : null;

        return start?.kind === 'requeued'
          ? 'requeued'
          : start?.kind === 'starts'
            ? start.run
            : null;
      },
      [workIn(registered.workspaceId.value)],
      until,
    );

    if (found === null) {
      await this.drainedForWaitingRuns(runner, registered, host);
      return null;
    }

    if (found === 'requeued') {
      return null;
    }

    return this.heldOrDropped(found, runner, into.id, (forRun, at) =>
      this.sandboxes.holdInSandbox(into.id, forRun({ host }), at),
    );
  }

  private async madeFromAnOlderImage(
    command: ClaimHostWorkCommand,
  ): Promise<boolean> {
    if (command.sandboxDigest === null) {
      return false;
    }

    return this.sandboxes.imageUpdatedSince(
      command.host,
      command.image,
      command.sandboxDigest,
    );
  }

  private async replacedOnceARunWaits(
    claimant: Claimant,
    into: { readonly id: string; readonly key: string },
    until: Date,
  ): Promise<void> {
    const { workspaceId } = claimant;
    const waits = await this.polls.polled(
      async () =>
        (await this.claims.waitsFor(claimant, this.clock.now()))
          ? 'waits'
          : null,
      [workIn(workspaceId.value)],
      until,
    );

    if (waits === null) {
      return;
    }

    await this.movedOff(
      into.id,
      await this.runs.queuedWithKey(
        workspaceId,
        WorkingCopyKey.parse(into.key),
      ),
    );
  }

  private lostItsImage(
    command: ClaimHostWorkCommand,
    into: SandboxTakingRuns,
  ): Promise<boolean> {
    return this.sandboxes.lostItsImage(into.id, command.host, command.image);
  }

  // A host reports its images one by one after it starts, so the image that a queued run names may still be on its way.
  private async replacedInNewImage(
    command: ClaimHostWorkCommand,
    into: SandboxTakingRuns,
    until: Date,
  ): Promise<void> {
    if ('warmFor' in into) {
      await this.sandboxes.drain(into.id);
      return;
    }

    const workspaceId = WorkspaceId.of(into.workspaceId);
    const key = WorkingCopyKey.parse(into.key);
    const image = RunnerImage.of(command.image);
    const waiting = await this.polls.polled(
      async () => {
        const queued = await this.runs.queuedWithKey(workspaceId, key);

        return ClaimOrder.leavesImage(queued, image) ? queued : null;
      },
      [workIn(into.workspaceId)],
      until,
    );

    if (waiting !== null) {
      await this.movedOff(into.id, waiting);
    }
  }

  private async movedOff(
    sandboxId: string,
    waiting: readonly Run[],
  ): Promise<void> {
    await this.sandboxes.drain(sandboxId);
    await this.runnerUpdates.moved(waiting, sandboxId, this.clock.now());
  }

  private async claimedIntoWarm(
    runner: RunnerId,
    registered: RegisteredClaimant,
    host: string,
    into: {
      readonly id: string;
      readonly warmFor: string;
      readonly fingerprint: string;
    },
    until: Date,
  ): Promise<Claimed | null> {
    const found = await this.polls.polled<Run | 'requeued'>(
      async () => {
        const now = this.clock.now();
        const workspaceId = registered.workspaceId.value;
        const held = [
          ...(await this.sandboxes.liveKeysIn(workspaceId, now)),
          ...(await this.sandboxes.requestedIn(workspaceId)).map(
            (each) => each.key,
          ),
        ];
        const run = await this.claims.next(
          claimantOf(runner, registered, {
            firstOfLine: LineId.of(into.warmFor),
            fingerprint: WarmFingerprint.of(into.fingerprint),
            avoiding: held.map((each) => WorkingCopyKey.parse(each)),
          }),
          now,
        );
        const start = run
          ? await this.starting.mayStart(run, runner, until)
          : null;

        return start?.kind === 'requeued'
          ? 'requeued'
          : start?.kind === 'starts'
            ? start.run
            : null;
      },
      [workIn(registered.workspaceId.value)],
      until,
    );

    if (found === null) {
      await this.drainedForWaitingRuns(runner, registered, host);
      return null;
    }

    if (found === 'requeued') {
      return null;
    }

    return this.heldOrDropped(found, runner, into.id, (forRun, at) =>
      this.sandboxes.adoptForRun(into.id, forRun({ host }), at),
    );
  }

  private async drainedForWaitingRuns(
    runner: RunnerId,
    registered: RegisteredClaimant,
    host: string,
  ): Promise<void> {
    await this.warmSlots.drainIdleOn(host, this.clock.now(), async () =>
      this.claims.waitsFor(
        claimantOf(
          runner,
          registered,
          await this.freshSandboxRouting(registered.workspaceId),
        ),
        this.clock.now(),
      ),
    );
  }

  private async heldOrDropped(
    found: Run,
    runner: RunnerId,
    sandboxId: string,
    hold: (
      forRun: (on: { host: string }) => SandboxForRun,
      at: Date,
    ) => Promise<boolean>,
  ): Promise<Claimed | null> {
    await this.taken.run(found, runner);

    const held = await hold(
      ({ host }) => sandboxForRun(found, host),
      this.clock.now(),
    ).catch(async (error: unknown) => {
      await this.taken.dropRun(found, runner).catch(() => undefined);
      throw error;
    });

    if (!held) {
      await this.taken.dropRun(found, runner);
      return null;
    }

    return {
      kind: 'work',
      work: claimedRun(found),
      sandboxId,
      sandboxToken: null,
      reused: true,
      workingCopies: null,
    };
  }
}
