import { workingCopyStoreContract } from '@runners/application/mappers/working-copy-store.mapper';
import type {
  Attachment,
  AttachedSandbox,
  AttachedSandboxesPort,
} from '@runners/application/ports/attached-sandboxes.port';
import type { SandboxPlacementsPort } from '@runners/application/ports/sandbox-placements.port';
import type { SandboxRetirementPort } from '@runners/application/ports/sandbox-retirement.port';
import type { SandboxUpkeepPort } from '@runners/application/ports/sandbox-upkeep.port';
import type {
  AuthenticatedSandbox,
  OpenedSandbox,
  ReadyWarmSandbox,
  RequestedSandbox,
  SandboxesPort,
  SandboxForRun,
  SandboxTakingRuns,
  StartedSandbox,
  StartedWarmSandbox,
} from '@runners/application/ports/sandboxes.port';
import type { HostSources } from '@runners/application/services/host-sources.service';
import { reviseSandbox } from '@runners/application/services/sandbox-revisions';
import { RunnerHost } from '@runners/domain/aggregates/runner-host.aggregate';
import { Sandbox } from '@runners/domain/aggregates/sandbox.aggregate';
import { SandboxKeyTakenError } from '@runners/domain/exceptions/sandbox-key-taken.error';
import { SandboxVersionConflictError } from '@runners/domain/exceptions/sandbox-version-conflict.error';
import { UnknownHostError } from '@runners/domain/exceptions/unknown-host.error';
import type { RunnerHostRepository } from '@runners/domain/repositories/runner-host.repository';
import type { SandboxRepository } from '@runners/domain/repositories/sandbox.repository';
import { hostCanBeAdded } from '@runners/domain/services/host-arrivals';
import { sandboxesToDrainOn } from '@runners/domain/services/sandbox-drains';
import { HostId } from '@runners/domain/value-objects/host-id.vo';
import { LeaseHolder } from '@runners/domain/value-objects/lease-holder.vo';
import type { SandboxDrainPolicy } from '@runners/domain/value-objects/sandbox-drain-policy.vo';
import { SandboxKey } from '@runners/domain/value-objects/sandbox-key.vo';
import { SandboxLease } from '@runners/domain/value-objects/sandbox-lease.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { IdGeneratorPort } from '@shared-kernel/application/ports/id-generator.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { TokenIssuer } from '@shared-kernel/application/ports/token-issuer.port';
import type {
  EntriesApart,
  EntriesApartOf,
} from '@shared-kernel/application/services/entries-apart';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { RunnerImage } from '@shared-kernel/domain/value-objects/runner-image.vo';
import type { RunnerOffer } from '@shared-kernel/domain/value-objects/runner-offer.vo';
import { SandboxId } from '@shared-kernel/domain/value-objects/sandbox-id.vo';
import { TokenHash } from '@shared-kernel/domain/value-objects/token-hash.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

const ATTEMPTS = 3;

const REQUESTS_PER_CLAIM = 20;

const GONE_PURGE_BATCH = 500;

const attachedSandboxOf = (
  sandbox: Sandbox,
  host: RunnerHost | null,
  now: Date,
): AttachedSandbox => ({
  open: sandbox.isOpen,
  ready: sandbox.isReadyOn(host, now),
});

const leaseHolderOf = (attachment: Attachment): LeaseHolder =>
  attachment.kind === 'editor'
    ? LeaseHolder.editor(attachment.holder)
    : LeaseHolder.forward(attachment.holder, {
        person: attachment.person,
        port: attachment.port,
      });

// Whoever leaves lets go once, and nobody tries again later. The connections of one person can all close at the same moment, while others renew theirs, and each writes the same sandbox.
const LET_GO_ATTEMPTS = 20;

export class Sandboxes
  implements
    SandboxesPort,
    AttachedSandboxesPort,
    SandboxUpkeepPort,
    SandboxRetirementPort
{
  readonly #upkeep: EntriesApart;

  constructor(
    private readonly sandboxes: SandboxRepository,
    private readonly hosts: RunnerHostRepository,
    private readonly placements: SandboxPlacementsPort,
    private readonly policy: SandboxDrainPolicy,
    private readonly ids: IdGeneratorPort,
    private readonly tokens: TokenIssuer,
    private readonly clock: ClockPort,
    private readonly logger: LoggerPort,
    private readonly sources: Pick<HostSources, 'of' | 'exists'>,
    apart: EntriesApartOf,
  ) {
    this.#upkeep = apart.job('Upkeep of idle sandboxes');
  }

  async holdForRun(
    run: SandboxForRun,
    at: Date,
  ): Promise<StartedSandbox | null> {
    const workspaceId = WorkspaceId.of(run.workspaceId);
    const key = run.key === null ? null : SandboxKey.of(run.key);
    const host = await this.hosts.find(HostId.of(run.hostId));

    if (!host) {
      throw new UnknownHostError(run.hostId);
    }

    const workingCopies = await this.sources.of(host.source);
    const kept = workingCopyStoreContract(workingCopies);

    for (let attempt = 1; ; attempt++) {
      const issued = this.tokens.issue();
      const tokenHash = TokenHash.of(issued.hash);

      try {
        const open = key
          ? await this.sandboxes.openFor(workspaceId, key)
          : null;

        if (open?.isRequested) {
          const placed = open
            .placeOn(host, tokenHash, workingCopies, at)
            .holdRun(RunId.of(run.runId), at, run.attempt);

          await this.sandboxes.save(placed);
          return {
            id: placed.id.value,
            token: issued.token,
            workingCopies: kept,
          };
        }

        // Two runs of one key can be claimed at once, each before the other had a sandbox.
        if (
          open?.isKeptFrom(RunId.of(run.runId), await this.hostOf(open), at)
        ) {
          return null;
        }

        if (open) {
          const replaced = open.replacedForRun();

          if (replaced !== open) {
            await this.sandboxes.save(replaced);
          }
        }

        const started = Sandbox.startForRun({
          id: SandboxId.of(this.ids.generate()),
          workspaceId,
          key,
          host,
          tokenHash,
          workingCopies,
          runId: RunId.of(run.runId),
          attempt: run.attempt,
          at,
        });

        await this.sandboxes.add(started);
        return {
          id: started.id.value,
          token: issued.token,
          workingCopies: kept,
        };
      } catch (error) {
        if (
          !(error instanceof SandboxVersionConflictError) ||
          attempt >= ATTEMPTS
        ) {
          throw error;
        }
      }
    }
  }

  async takingRuns(
    sandboxId: string,
    hostId: string,
  ): Promise<SandboxTakingRuns | null> {
    const found = await this.sandboxes.find(SandboxId.of(sandboxId));
    const host = found ? await this.hosts.find(HostId.of(hostId)) : null;
    const now = this.clock.now();

    if (!found || !host) {
      return null;
    }

    if (found.key && found.takesRunOn(host, now)) {
      return {
        id: found.id.value,
        workspaceId: found.workspaceId.value,
        key: found.key.value,
      };
    }

    return found.warm && found.takesFirstRunOn(host, now)
      ? {
          id: found.id.value,
          workspaceId: found.workspaceId.value,
          warmFor: found.warm.lineId.value,
          fingerprint: found.warm.fingerprint,
        }
      : null;
  }

  async imageUpdatedSince(
    hostId: string,
    image: string,
    madeFrom: string,
  ): Promise<boolean> {
    if (
      !RunnerImage.isWellFormed(image) ||
      !RunnerImage.isWellFormed(madeFrom)
    ) {
      return false;
    }

    const host = await this.hosts.find(HostId.of(hostId));

    return (
      host?.updatedImageSince(
        RunnerImage.of(image),
        RunnerImage.of(madeFrom),
      ) ?? false
    );
  }

  async lostItsImage(
    sandboxId: string,
    hostId: string,
    image: string,
  ): Promise<boolean> {
    const found = await this.sandboxes.find(SandboxId.of(sandboxId));
    const host = found ? await this.hosts.find(HostId.of(hostId)) : null;

    return (
      found !== null &&
      host !== null &&
      found.lostItsImageOn(host, RunnerImage.of(image))
    );
  }

  holdInSandbox(
    sandboxId: string,
    run: SandboxForRun,
    at: Date,
  ): Promise<boolean> {
    return this.heldIn(sandboxId, run, (sandbox, forRun, host) =>
      sandbox.holdRunFor(forRun, host, at),
    );
  }

  adoptForRun(
    sandboxId: string,
    run: SandboxForRun,
    at: Date,
  ): Promise<boolean> {
    return this.heldIn(sandboxId, run, (sandbox, forRun, host) =>
      sandbox.adoptFor(forRun, host, at),
    );
  }

  private async heldIn(
    sandboxId: string,
    run: SandboxForRun,
    change: (
      sandbox: Sandbox,
      forRun: {
        runId: RunId;
        attempt: number;
        workspaceId: WorkspaceId;
        key: SandboxKey | null;
        line: LineId | null;
        lineFingerprint: string | null;
      },
      host: RunnerHost,
    ) => Sandbox,
  ): Promise<boolean> {
    const found = await this.sandboxes.find(SandboxId.of(sandboxId));
    const host = found ? await this.hosts.find(HostId.of(run.hostId)) : null;

    if (!found || !host) {
      return false;
    }

    const forRun = {
      runId: RunId.of(run.runId),
      attempt: run.attempt,
      workspaceId: WorkspaceId.of(run.workspaceId),
      key: run.key === null ? null : SandboxKey.of(run.key),
      line: run.line === null ? null : LineId.of(run.line),
      lineFingerprint: run.lineFingerprint,
    };
    try {
      const held = await reviseSandbox(this.sandboxes, found, (sandbox) =>
        change(sandbox, forRun, host),
      );

      return held?.holdsRun(forRun.runId) ?? false;
    } catch (error) {
      if (error instanceof SandboxKeyTakenError) {
        return false;
      }

      throw error;
    }
  }

  async liveKeysIn(workspaceId: string, at: Date): Promise<readonly string[]> {
    const keys = await this.placements.liveKeysOnHostsHeardAfter(
      WorkspaceId.of(workspaceId),
      RunnerHost.onlineCutoff(at),
    );

    return keys.map((key) => key.value);
  }

  async releaseRun(
    runId: string,
    at: Date,
    attempt: number | null = null,
  ): Promise<void> {
    const run = RunId.of(runId);

    for (const holding of await this.sandboxes.holdingRun(run)) {
      await reviseSandbox(this.sandboxes, holding, (sandbox) =>
        sandbox.releaseRun(run, at, attempt),
      );
    }
  }

  async retireRun(runId: string, at: Date): Promise<void> {
    const run = RunId.of(runId);

    for (const holding of await this.sandboxes.holdingRun(run)) {
      await reviseSandbox(this.sandboxes, holding, (sandbox) =>
        sandbox.retireRun(run, at),
      );
    }
  }

  async retire(workspaceId: string, key: string): Promise<void> {
    const open = await this.sandboxes.openFor(
      WorkspaceId.of(workspaceId),
      SandboxKey.of(key),
    );

    if (!open) {
      return;
    }

    const retired = await reviseSandbox(this.sandboxes, open, (sandbox) =>
      sandbox.retire(this.clock.now()),
    );

    if (retired && !retired.isOpen) {
      this.logger.info(
        {
          sandboxId: open.id.value,
          hostId: open.hostId?.value ?? null,
          state: retired.current,
        },
        'Retired the sandbox of finished work',
      );
    }
  }

  async keepOpen(workspaceId: string, key: string): Promise<void> {
    const open = await this.sandboxes.openFor(
      WorkspaceId.of(workspaceId),
      SandboxKey.of(key),
    );

    if (open) {
      await reviseSandbox(this.sandboxes, open, (sandbox) =>
        sandbox.stayOpen(),
      );
    }
  }

  async replace(workspaceId: string, key: string): Promise<void> {
    const open = await this.sandboxes.openFor(
      WorkspaceId.of(workspaceId),
      SandboxKey.of(key),
    );

    if (open) {
      await reviseSandbox(this.sandboxes, open, (sandbox) =>
        sandbox.replacedForRun(),
      );
    }
  }

  async open(
    workspaceId: string,
    key: string,
    at: Date,
  ): Promise<OpenedSandbox> {
    const workspace = WorkspaceId.of(workspaceId);
    const sandboxKey = SandboxKey.of(key);

    for (let attempt = 1; ; attempt++) {
      const open = await this.sandboxes.openFor(workspace, sandboxKey);

      if (open) {
        return {
          id: open.id.value,
          state: open.statusOn(await this.hostOf(open), at),
        };
      }

      const requested = Sandbox.request({
        id: SandboxId.of(this.ids.generate()),
        workspaceId: workspace,
        key: sandboxKey,
        at,
      });

      try {
        await this.sandboxes.add(requested);

        this.logger.info(
          { sandboxId: requested.id.value, workspaceId, key },
          'Requested a sandbox with no run',
        );

        return {
          id: requested.id.value,
          state: requested.statusOn(null, at),
        };
      } catch (error) {
        if (
          !(error instanceof SandboxVersionConflictError) ||
          attempt >= ATTEMPTS
        ) {
          throw error;
        }
      }
    }
  }

  async requestedIn(workspaceId: string): Promise<readonly RequestedSandbox[]> {
    const requested = await this.sandboxes.requestedIn(
      WorkspaceId.of(workspaceId),
      REQUESTS_PER_CLAIM,
    );

    return requested.flatMap((each) =>
      each.key ? [{ id: each.id.value, key: each.key.value }] : [],
    );
  }

  async startRequested(
    sandboxId: string,
    hostId: string,
    at: Date,
  ): Promise<StartedSandbox | null> {
    const found = await this.sandboxes.find(SandboxId.of(sandboxId));
    const host = found?.isRequested
      ? await this.hosts.find(HostId.of(hostId))
      : null;

    if (!found?.isRequested || !host) {
      return null;
    }

    const issued = this.tokens.issue();
    const workingCopies = await this.sources.of(host.source);

    try {
      await this.sandboxes.save(
        found.placeOn(host, TokenHash.of(issued.hash), workingCopies, at),
      );
    } catch (error) {
      if (error instanceof SandboxVersionConflictError) {
        return null;
      }

      throw error;
    }

    return {
      id: found.id.value,
      token: issued.token,
      workingCopies: workingCopyStoreContract(workingCopies),
    };
  }

  async requestedWarmIn(workspaceId: string): Promise<readonly string[]> {
    const warm = await this.sandboxes.openWarmIn(WorkspaceId.of(workspaceId));

    return warm.filter((each) => each.isRequested).map((each) => each.id.value);
  }

  async startWarm(
    sandboxId: string,
    hostId: string,
    offer: RunnerOffer,
    at: Date,
  ): Promise<StartedWarmSandbox | null> {
    const found = await this.sandboxes.find(SandboxId.of(sandboxId));
    const host = found?.warmFits(offer)
      ? await this.hosts.find(HostId.of(hostId))
      : null;

    if (!found?.warm || !host || !found.warmFitsOn(host, offer, at)) {
      return null;
    }

    const issued = this.tokens.issue();
    const workingCopies = await this.sources.of(host.source);

    try {
      await this.sandboxes.save(
        found.placeWarmOn(
          host,
          offer,
          TokenHash.of(issued.hash),
          workingCopies,
          at,
        ),
      );
    } catch (error) {
      if (error instanceof SandboxVersionConflictError) {
        return null;
      }

      throw error;
    }

    this.logger.info(
      { sandboxId, hostId, lineId: found.warm.lineId.value },
      'Starting a warm sandbox',
    );

    return {
      id: found.id.value,
      token: issued.token,
      workingCopies: workingCopyStoreContract(workingCopies),
      warm: {
        line: found.warm.lineId.value,
        checkouts: found.warm.checkouts.map((each) => ({
          path: each.path,
          setup: each.setup,
        })),
        base: found.base
          ? {
              name: found.base.name.value,
              from: found.base.from?.value ?? null,
            }
          : null,
      },
    };
  }

  async readyWarmIn(
    workspaceId: string,
    at: Date,
  ): Promise<readonly ReadyWarmSandbox[]> {
    const workspace = WorkspaceId.of(workspaceId);
    const warm = await this.sandboxes.openWarmIn(workspace);
    const hosts = warm.some((each) => each.isPlaced)
      ? await this.hosts.inWorkspace(workspace)
      : [];

    return warm.flatMap((sandbox) => {
      const host = hosts.find((each) => sandbox.isOn(each.id));

      return sandbox.warm && host && sandbox.takesFirstRunOn(host, at)
        ? [
            {
              id: sandbox.id.value,
              line: sandbox.warm.lineId.value,
              fingerprint: sandbox.warm.fingerprint,
            },
          ]
        : [];
    });
  }

  async drain(sandboxId: string): Promise<void> {
    const found = await this.sandboxes.find(SandboxId.of(sandboxId));

    if (!found) {
      return;
    }

    const drained = await reviseSandbox(this.sandboxes, found, (sandbox) =>
      sandbox.drainedWhenPlaced(),
    );

    if (drained && drained !== found) {
      this.logger.info(
        { sandboxId, hostId: found.hostId?.value },
        'Draining a sandbox that cannot take its queued run',
      );
    }
  }

  async holdArchive(
    sandboxId: string,
    runId: string,
    attempt: number,
    at: Date,
  ): Promise<boolean> {
    return this.archiveLeased(sandboxId, runId, attempt, at, (sandbox, run) =>
      sandbox.holdArchiveOf(run, attempt, at),
    );
  }

  async renewArchive(
    sandboxId: string,
    runId: string,
    attempt: number,
    at: Date,
  ): Promise<boolean> {
    return this.archiveLeased(sandboxId, runId, attempt, at, (sandbox, run) =>
      sandbox.renewArchiveOf(run, attempt, at),
    );
  }

  async releaseArchive(
    sandboxId: string,
    runId: string,
    attempt: number,
    at: Date,
  ): Promise<void> {
    const found = await this.sandboxes.find(SandboxId.of(sandboxId));

    if (found) {
      const run = RunId.of(runId);

      await reviseSandbox(this.sandboxes, found, (sandbox) =>
        sandbox.releaseArchiveOf(run, attempt, at),
      );
    }
  }

  async archivedAttemptOf(
    sandboxId: string,
    runId: string,
    at: Date,
  ): Promise<number | null> {
    const found = await this.sandboxes.find(SandboxId.of(sandboxId));

    return found?.archivedAttemptOf(RunId.of(runId), at) ?? null;
  }

  private async archiveLeased(
    sandboxId: string,
    runId: string,
    attempt: number,
    at: Date,
    revise: (sandbox: Sandbox, run: RunId) => Sandbox,
  ): Promise<boolean> {
    const found = await this.sandboxes.find(SandboxId.of(sandboxId));

    if (!found) {
      return false;
    }

    const run = RunId.of(runId);
    const leased = await reviseSandbox(this.sandboxes, found, (sandbox) =>
      revise(sandbox, run),
    );

    return leased?.archivedAttemptOf(run, at) === attempt;
  }

  async holdAttached(
    sandboxId: string,
    attachment: Attachment,
    at: Date,
  ): Promise<AttachedSandbox | null> {
    const found = await this.sandboxes.find(SandboxId.of(sandboxId));

    if (!found?.isOpen) {
      return null;
    }

    const holder = leaseHolderOf(attachment);
    const held = await reviseSandbox(this.sandboxes, found, (sandbox) =>
      sandbox.holdAttached(holder, at),
    );

    return held?.holdsAttached(holder)
      ? attachedSandboxOf(held, await this.hostOf(held), at)
      : null;
  }

  async renewAttached(
    sandboxId: string,
    attachment: Attachment,
    at: Date,
  ): Promise<AttachedSandbox | null> {
    const found = await this.sandboxes.find(SandboxId.of(sandboxId));

    if (!found?.isOpen) {
      return null;
    }

    const holder = leaseHolderOf(attachment);
    const renewed = await reviseSandbox(this.sandboxes, found, (sandbox) =>
      sandbox.renewAttached(holder, at),
    );

    return renewed?.withoutExpiredLeases(at).holdsAttached(holder)
      ? attachedSandboxOf(renewed, await this.hostOf(renewed), at)
      : null;
  }

  async heldBy(
    sandboxId: string,
    attachment: Attachment,
    at: Date,
  ): Promise<boolean> {
    const found = await this.sandboxes.find(SandboxId.of(sandboxId));

    return (
      found?.isOpen === true &&
      found.withoutExpiredLeases(at).holdsAttached(leaseHolderOf(attachment))
    );
  }

  async heldByAnEditor(
    workspaceId: string,
    key: string,
    at: Date,
  ): Promise<boolean> {
    const open = await this.sandboxes.openFor(
      WorkspaceId.of(workspaceId),
      SandboxKey.of(key),
    );

    return !!open && open.holdsAnEditorAt(at);
  }

  async releaseAttached(
    sandboxId: string,
    attachment: Attachment,
    at: Date,
  ): Promise<void> {
    const found = await this.sandboxes.find(SandboxId.of(sandboxId));

    if (found) {
      const holder = leaseHolderOf(attachment);

      await reviseSandbox(
        this.sandboxes,
        found,
        (sandbox) => sandbox.releaseAttached(holder, at),
        LET_GO_ATTEMPTS,
      );
    }
  }

  async stateOf(sandboxId: string): Promise<AttachedSandbox | null> {
    const found = await this.sandboxes.find(SandboxId.of(sandboxId));

    return found
      ? attachedSandboxOf(found, await this.hostOf(found), this.clock.now())
      : null;
  }

  renewEvery(): number {
    return SandboxLease.attachedRenewalMs();
  }

  async readyOn(sandboxId: string): Promise<string | null> {
    const found = await this.sandboxes.find(SandboxId.of(sandboxId));

    const host = found ? await this.hostOf(found) : null;

    return found?.isReadyOn(host, this.clock.now()) && host
      ? host.id.value
      : null;
  }

  async authenticate(
    token: string | undefined,
  ): Promise<AuthenticatedSandbox | null> {
    if (!nonEmpty(token)) {
      return null;
    }

    const found = await this.sandboxes.liveByTokenHash(
      TokenHash.of(this.tokens.hash(token)),
    );

    return found
      ? {
          id: found.id.value,
          workspaceId: found.workspaceId.value,
          key: found.key?.value ?? null,
          open: found.isOpen,
        }
      : null;
  }

  async canAddHost(host: RunnerHost): Promise<boolean> {
    return hostCanBeAdded(
      host,
      await this.sandboxes.liveOn(host.id),
      this.clock.now(),
    );
  }

  async foundOn(host: RunnerHost): Promise<void> {
    for (const live of await this.sandboxes.liveOn(host.id)) {
      await reviseSandbox(this.sandboxes, live, (sandbox) =>
        sandbox.foundOn(host),
      );
    }
  }

  async toDrainOn(host: RunnerHost): Promise<readonly string[]> {
    return sandboxesToDrainOn(
      host,
      await this.sandboxes.liveOn(host.id),
      this.clock.now(),
    )
      .map((each) => each.value)
      .sort();
  }

  async drainWarmOn(hostId: HostId): Promise<void> {
    for (const live of await this.sandboxes.liveOn(hostId)) {
      await reviseSandbox(this.sandboxes, live, (sandbox) =>
        sandbox.drainedByStopOf(hostId),
      );
    }
  }

  async loseAllOn(hostId: HostId, at: Date): Promise<void> {
    for (const live of await this.sandboxes.liveOn(hostId)) {
      await reviseSandbox(this.sandboxes, live, (sandbox) =>
        sandbox.droppedBy(hostId, at),
      );
    }
  }

  async droppedBy(
    hostId: HostId,
    sandboxId: SandboxId,
    at: Date,
  ): Promise<void> {
    const found = await this.sandboxes.find(sandboxId);

    if (found) {
      await reviseSandbox(this.sandboxes, found, (sandbox) =>
        sandbox.droppedBy(hostId, at),
      );
    }
  }

  async drainIdle(now: Date): Promise<void> {
    await this.#upkeep.work({ key: 'purge of gone sandboxes' }, () =>
      this.purgeGone(now),
    );

    for (const idle of await this.sandboxes.idleSince(
      new Date(now.getTime() - this.policy.shortestMs),
    )) {
      await this.kept('drain', idle, async (found) => {
        const drained = await reviseSandbox(this.sandboxes, found, (sandbox) =>
          sandbox.drainedWhenDue(this.policy, now),
        );

        if (drained && drained !== found) {
          this.logger.info(
            { sandboxId: found.id.value, hostId: found.hostId?.value ?? null },
            'Draining an idle sandbox',
          );
        }
      });
    }

    for (const retiring of await this.sandboxes.retiring()) {
      await this.kept('retire', retiring, (found) =>
        reviseSandbox(this.sandboxes, found, (sandbox) =>
          sandbox.withoutExpiredLeases(now),
        ),
      );
    }

    for (const archiving of await this.sandboxes.withArchiveLeaseRenewedBefore(
      SandboxLease.archiveRenewedBefore(now),
    )) {
      await this.kept('archive', archiving, (found) =>
        reviseSandbox(this.sandboxes, found, (sandbox) =>
          sandbox.withoutExpiredLeases(now),
        ),
      );
    }

    for (const id of await this.placements.liveOnHostsMissedOrSilentSince(
      RunnerHost.onlineCutoff(now),
    )) {
      await this.kept('strand', { id }, (found) => this.stranded(found, now));
    }

    for (const id of await this.placements.unreportedStartedBefore(
      Sandbox.unreportedStartedBefore(now),
    )) {
      await this.kept('unreported', { id }, (found) =>
        this.unreported(found, now),
      );
    }
  }

  // One sandbox that cannot be kept up must not keep the others from being drained. Each step of its upkeep waits on its own.
  private async kept(
    step: string,
    { id, workspaceId }: { id: SandboxId; workspaceId?: WorkspaceId },
    work: (found: Sandbox) => Promise<unknown>,
  ): Promise<void> {
    await this.#upkeep.work(
      {
        key: `${step} ${id.value}`,
        about: workspaceId ? { workspaceId: workspaceId.value } : {},
        named: { sandboxId: id.value },
      },
      async () => {
        const found = await this.sandboxes.find(id);

        if (found) {
          await work(found);
        }
      },
    );
  }

  private async stranded(placed: Sandbox, now: Date): Promise<void> {
    await reviseSandbox(this.sandboxes, placed, async (sandbox) => {
      const host = await this.hostOf(sandbox);

      return host
        ? sandbox.strandedOn(host, now)
        : sandbox.withoutHost(await this.sources.exists(sandbox.source), now);
    });
  }

  private async unreported(found: Sandbox, now: Date): Promise<void> {
    const host = await this.hostOf(found);

    if (host) {
      await reviseSandbox(this.sandboxes, found, (sandbox) =>
        sandbox.unreportedOn(host, now),
      );
    }
  }

  private async purgeGone(now: Date): Promise<void> {
    const cutoff = Sandbox.goneBefore(now);
    let purged = 0;

    for (;;) {
      const removed = await this.sandboxes.purgeGoneBefore(
        cutoff,
        GONE_PURGE_BATCH,
      );

      purged += removed;

      if (removed < GONE_PURGE_BATCH) {
        break;
      }
    }

    if (purged > 0) {
      this.logger.info({ purged }, 'Purged sandboxes gone for a day');
    }
  }

  private async hostOf(sandbox: Sandbox): Promise<RunnerHost | null> {
    const host = sandbox.hostId ? await this.hosts.find(sandbox.hostId) : null;

    return host && sandbox.isHostedBy(host) ? host : null;
  }
}
