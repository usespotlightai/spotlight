import type { PlatformEgressSettings } from '@runners/application/ports/platform-egress-settings.port';
import type { PlatformPoolSettings } from '@runners/application/ports/platform-pool-settings.port';
import type {
  ProvisionAnswer,
  ProvisionCallsPort,
  ProvisionEgress,
  ProvisionedWork,
  ProvisionerOwner,
} from '@runners/application/ports/provision-calls.port';
import type { ProvisionSecretsPort } from '@runners/application/ports/provision-secrets.port';
import type { CredentialSourceRef } from '@runners/application/ports/runner-authenticator.port';
import type {
  LeasedWork,
  ProvisionedRunner,
  ProvisionRequest,
  RunnersPort,
  StartedRunner,
  WorkToProvision,
} from '@runners/application/ports/runners.port';
import type { SandboxPlacementsPort } from '@runners/application/ports/sandbox-placements.port';
import type { FullPools } from '@runners/application/services/full-pools';
import { occupancyOf } from '@runners/application/services/pool-occupancy';
import { reviseRunner } from '@runners/application/services/runner-revisions';
import type { UnreadyImages } from '@runners/application/services/unready-images';
import type { RunnerHost } from '@runners/domain/aggregates/runner-host.aggregate';
import type { RunnerPool } from '@runners/domain/aggregates/runner-pool.aggregate';
import type { RunnerTrust } from '@runners/domain/aggregates/runner-trust.aggregate';
import { Runner } from '@runners/domain/aggregates/runner.aggregate';
import { ProvisionSecretDecryptionFailedError } from '@runners/domain/exceptions/provision-secret-decryption-failed.error';
import type { EgressRepository } from '@runners/domain/repositories/egress.repository';
import type { RunnerHostRepository } from '@runners/domain/repositories/runner-host.repository';
import type { RunnerPoolRepository } from '@runners/domain/repositories/runner-pool.repository';
import type { RunnerTrustRepository } from '@runners/domain/repositories/runner-trust.repository';
import type { RunnerRepository } from '@runners/domain/repositories/runner.repository';
import type { SandboxRepository } from '@runners/domain/repositories/sandbox.repository';
import { allowsUrl } from '@runners/domain/services/allows-url';
import { egressAvailability } from '@runners/domain/services/egress-naming';
import { CredentialSource } from '@runners/domain/value-objects/credential-source.vo';
import type { EgressReference } from '@runners/domain/value-objects/egress-reference.vo';
import type { EgressUrl } from '@runners/domain/value-objects/egress-url.vo';
import { HostId } from '@runners/domain/value-objects/host-id.vo';
import { HostRelease } from '@runners/domain/value-objects/host-release.vo';
import type {
  PoolMode,
  PushAccess,
} from '@runners/domain/value-objects/pool-access.vo';
import type { ProvisionUrl } from '@runners/domain/value-objects/provision-url.vo';
import { RunnerTrustId } from '@runners/domain/value-objects/runner-trust-id.vo';
import { RunnerWork } from '@runners/domain/value-objects/runner-work.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { IdGeneratorPort } from '@shared-kernel/application/ports/id-generator.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type {
  NewToken,
  TokenIssuer,
} from '@shared-kernel/application/ports/token-issuer.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { PoolId } from '@shared-kernel/domain/value-objects/pool-id.vo';
import { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import { RunnerImage } from '@shared-kernel/domain/value-objects/runner-image.vo';
import { SandboxId } from '@shared-kernel/domain/value-objects/sandbox-id.vo';
import type { SigningSecret } from '@shared-kernel/domain/value-objects/signing-secret.vo';
import { TokenHash } from '@shared-kernel/domain/value-objects/token-hash.vo';

type Began<Through> =
  | { readonly outcome: 'began'; readonly through: Through }
  | { readonly outcome: 'full' }
  | { readonly outcome: 'gone' };

type Starting = (through: RunnerPool | RunnerTrust) => Runner;

interface Entering {
  readonly sandbox: SandboxId;
  readonly host: HostId;
}

type Unusable = { readonly outcome: 'unusable'; readonly detail: string };

type Answered = ProvisionAnswer | Unusable;

type ResolvedEgress =
  | { readonly outcome: 'found'; readonly url: EgressUrl | null }
  | Unusable;

interface Provisioner {
  readonly owner: ProvisionerOwner;
  readonly url: ProvisionUrl;
}

type ResolvedSecret =
  | { readonly outcome: 'found'; readonly secret: SigningSecret }
  | Unusable;

const NO_EGRESS_NAMED: ProvisionedRunner = {
  outcome: 'failed',
  kind: 'unusable',
  detail:
    'The pool names no egress now. A run whose secrets egress injects needs one.',
};

export interface RunnersSettings {
  readonly insecureAllowed: boolean;
  readonly platformEgress: PlatformEgressSettings | null;
  readonly platformPool: PlatformPoolSettings | null;
}

const provisionedWork = (work: WorkToProvision): ProvisionedWork => {
  switch (work.kind) {
    case 'run':
      return { kind: 'run', runId: work.id };
    case 'check':
      return {
        kind: 'check',
        stackId: work.id,
        runId: work.runId?.value ?? null,
      };
    case 'diff':
      return { kind: 'diff', diffId: work.id };
  }
};

export class Runners implements RunnersPort {
  constructor(
    private readonly pools: RunnerPoolRepository,
    private readonly trusts: RunnerTrustRepository,
    private readonly hosts: RunnerHostRepository,
    private readonly runners: RunnerRepository,
    private readonly sandboxes: SandboxRepository,
    private readonly placements: SandboxPlacementsPort,
    private readonly egresses: EgressRepository,
    private readonly calls: ProvisionCallsPort,
    private readonly secrets: ProvisionSecretsPort,
    private readonly settings: RunnersSettings,
    private readonly tokens: TokenIssuer,
    private readonly ids: IdGeneratorPort,
    private readonly transaction: TransactionPort,
    private readonly logger: LoggerPort,
    private readonly fullPools: FullPools,
    private readonly unreadyImages: UnreadyImages,
    private readonly clock: ClockPort,
  ) {}

  async reports(source: CredentialSourceRef, host: string): Promise<boolean> {
    const known = await this.hostNamed(host);

    return (
      known?.hasSource(CredentialSource.of(source.kind, source.id)) ?? false
    );
  }

  async isAnothersHost(
    source: CredentialSourceRef,
    host: string,
  ): Promise<boolean> {
    const known = await this.hostNamed(host);

    return (
      known !== null &&
      !known.hasSource(CredentialSource.of(source.kind, source.id))
    );
  }

  private async hostNamed(name: string): Promise<RunnerHost | null> {
    let hostId: HostId;

    try {
      hostId = HostId.of(name);
    } catch {
      return null;
    }

    return this.hosts.find(hostId);
  }

  private refused(
    source: CredentialSourceRef,
    host: string,
    reason: 'host-unreported' | 'host-outdated' | 'image-unreported',
  ): void {
    this.logger.warn(
      { source: source.kind, sourceId: source.id, host, reason },
      'Refused to start a runner',
    );
  }

  async start(
    source: CredentialSourceRef,
    host: string,
    image: string,
    at: Date,
    claimBy: Date,
    into: string | null = null,
  ): Promise<StartedRunner> {
    const hostId = HostId.of(host);
    const known = await this.hosts.find(hostId);

    if (!known?.hasSource(CredentialSource.of(source.kind, source.id))) {
      this.refused(source, host, 'host-unreported');
      return { outcome: 'host-unreported' };
    }

    if (known.isOutdated) {
      this.refused(source, host, 'host-outdated');
      return {
        outcome: 'host-outdated',
        release: known.report.release.value,
        minimum: HostRelease.MINIMUM.value,
      };
    }

    const supported = known.supportedImage(RunnerImage.of(image));

    if (!supported) {
      this.refused(source, host, 'image-unreported');
      return { outcome: 'image-unreported' };
    }

    const runnerId = RunnerId.of(this.ids.generate());
    const issued = this.tokens.issue();
    const egress = this.tokens.issue();
    const entering: Entering | null = nonEmpty(into)
      ? { sandbox: SandboxId.of(into), host: hostId }
      : null;
    const starting: Starting = (through) =>
      Runner.start({
        id: runnerId,
        through,
        host: hostId,
        enters: entering?.sandbox ?? null,
        tokenHash: TokenHash.of(issued.hash),
        egressTokenHash: TokenHash.of(egress.hash),
        proxyCredentialHash: null,
        installed: supported.harnesses,
        running: supported.running,
        at,
        claimBy,
      });
    const began =
      source.kind === 'trust'
        ? await this.beganThroughTrust(
            RunnerTrustId.of(source.id),
            'pull',
            at,
            starting,
            entering,
          )
        : await this.beganThroughPool(
            PoolId.of(source.id),
            'pull',
            at,
            starting,
            entering,
          );

    return began.outcome === 'began'
      ? {
          outcome: 'started',
          runnerId,
          token: issued.token,
          egressToken: egress.token,
        }
      : began;
  }

  async provision(
    request: ProvisionRequest,
    at: Date,
  ): Promise<ProvisionedRunner> {
    // Another call can have found the pool full since the caller chose it.
    if (this.fullPools.holds(request.poolId, this.clock.now())) {
      return { outcome: 'full' };
    }

    const image = request.image === null ? null : RunnerImage.of(request.image);

    const answered = this.unreadyImages.ask(
      request.poolId,
      image,
      this.clock.now(),
    );

    if (!answered) {
      return { outcome: 'not-ready' };
    }

    try {
      return await this.provisionWith(request, image, at);
    } finally {
      answered();
    }
  }

  private async provisionWith(
    request: ProvisionRequest,
    image: RunnerImage | null,
    at: Date,
  ): Promise<ProvisionedRunner> {
    const issued = this.tokens.issue();
    let credential: NewToken | null = null;
    const began = await this.beganThroughPool(
      PoolId.of(request.poolId),
      'push',
      at,
      (through) => {
        credential = through.egress ? this.tokens.issue() : null;

        return Runner.start({
          id: request.runnerId,
          through,
          host: null,
          enters: null,
          tokenHash: TokenHash.of(issued.hash),
          egressTokenHash: null,
          proxyCredentialHash: credential
            ? TokenHash.of(credential.hash)
            : null,
          installed: [],
          running: null,
          at,
          claimBy: request.claimBy,
        });
      },
      null,
      (pool) => {
        if (!pool.servesEgressNeed(request.needsEgress)) {
          return NO_EGRESS_NAMED;
        }

        // The operator withdrew the allowance after the pool was chosen. Another pool can still take the work.
        return pool.takes({
          kind: request.work.kind,
          usesSecrets: request.usesSecrets,
        })
          ? null
          : ({ outcome: 'gone' } as const);
      },
    );

    if (began.outcome !== 'began') {
      return began;
    }

    const answer = await this.called(
      began.through,
      request,
      issued.token,
      credential,
      at,
    );

    if (answer.outcome === 'accepted') {
      this.fullPools.noteAccepted(request.poolId, at);
      this.unreadyImages.noteAccepted(request.poolId, image, at);
      return { outcome: 'provisioned' };
    }

    await this.release(request.runnerId, at).catch((error: unknown) => {
      this.logger.error(
        { err: error, runner: request.runnerId.value },
        'Releasing a runner that was not provisioned',
      );
    });

    if (answer.outcome === 'full') {
      // The wait starts when the 429 came, which can be up to the call's timeout after `at`.
      this.fullPools.noteFull(request.poolId, {
        calledAt: at,
        answeredAt: this.clock.now(),
        retryAfterMs: answer.retryAfterMs,
      });
      return { outcome: 'full' };
    }

    if (answer.outcome === 'not-ready') {
      this.unreadyImages.noteNotReady(request.poolId, image, {
        calledAt: at,
        answeredAt: this.clock.now(),
        retryAfterMs: answer.retryAfterMs,
      });
      this.logger.info(
        {
          pool: request.poolId,
          image: request.image,
          work: request.work,
          reason: answer.detail,
        },
        'Push pool is not ready for this work',
      );
      return { outcome: 'not-ready' };
    }

    return { outcome: 'failed', kind: answer.outcome, detail: answer.detail };
  }

  async claim(runnerId: RunnerId, work: LeasedWork, at: Date): Promise<void> {
    await reviseRunner(this.runners, runnerId, (runner) =>
      runner.claim(RunnerWork.of(work.kind, work.id), at),
    );
  }

  async release(runnerId: RunnerId, at: Date): Promise<void> {
    await reviseRunner(this.runners, runnerId, (runner) => runner.release(at));
  }

  async reservationDropped(runnerId: RunnerId, at: Date): Promise<void> {
    await reviseRunner(this.runners, runnerId, (runner) =>
      runner.reservationDropped(at),
    );
  }

  async egressRefused(runnerId: RunnerId): Promise<boolean> {
    const runner = await this.runners.find(runnerId);

    return runner?.egressWasRefused ?? false;
  }

  async workEnded(
    work: LeasedWork,
    at: Date,
    by: RunnerId | null,
  ): Promise<void> {
    const leasing = await this.runners.findByWork(
      RunnerWork.of(work.kind, work.id),
    );

    for (const each of leasing) {
      if (by && !each.id.equals(by)) {
        continue;
      }

      await reviseRunner(this.runners, each.id, (runner) => runner.ended(at));
    }
  }

  async leaseOf(runnerId: RunnerId): Promise<LeasedWork | null> {
    const work = (await this.runners.find(runnerId))?.work ?? null;

    return work && { kind: work.kind, id: work.id };
  }

  private async called(
    pool: RunnerPool,
    request: ProvisionRequest,
    token: string,
    credential: NewToken | null,
    at: Date,
  ): Promise<Answered> {
    const provisioner = this.provisionerOf(pool);

    if (!allowsUrl(provisioner.url, this.settings.insecureAllowed)) {
      return {
        outcome: 'not-allowed',
        detail: 'Provision URL must be https. Its calls carry a one-run token.',
      };
    }

    const resolved = await this.resolveEgress(pool, pool.egress);

    if (resolved.outcome !== 'found') {
      return resolved;
    }

    if (
      resolved.url &&
      !allowsUrl(resolved.url, this.settings.insecureAllowed)
    ) {
      return {
        outcome: 'not-allowed',
        detail:
          'Egress URL must be https. Runners send their proxy credential to it.',
      };
    }

    const egress: ProvisionEgress | null =
      resolved.url && credential
        ? {
            url: resolved.url.value,
            credential: credential.token,
            traffic: pool.egressTraffic.value,
          }
        : null;

    if (resolved.url && !egress) {
      throw new InconsistentStateError(
        'runner',
        'was started for an egress with no proxy credential',
      );
    }

    const secret = await this.secretOf(pool);

    if (secret.outcome !== 'found') {
      return secret;
    }

    return this.calls.call({
      owner: provisioner.owner,
      url: provisioner.url,
      secret: secret.secret,
      messageId: request.runnerId.value,
      at,
      pool: pool.key.value,
      workspaceId: pool.workspaceId.value,
      work: provisionedWork(request.work),
      tags: request.tags,
      labels: request.labels,
      image: request.image,
      runnerId: request.runnerId.value,
      token,
      claimBy: request.claimBy,
      egress,
    });
  }

  private provisionerOf(pool: RunnerPool): Provisioner {
    if (pool.isPlatform) {
      return { owner: 'deployment', url: this.platformPool().url };
    }

    return { owner: 'workspace', url: this.pushAccessOf(pool).url };
  }

  private async secretOf(pool: RunnerPool): Promise<ResolvedSecret> {
    if (pool.isPlatform) {
      return { outcome: 'found', secret: this.platformPool().secret };
    }

    try {
      return {
        outcome: 'found',
        secret: await this.secrets.decrypt(
          pool,
          this.pushAccessOf(pool).secret,
        ),
      };
    } catch (error) {
      if (error instanceof ProvisionSecretDecryptionFailedError) {
        return {
          outcome: 'unusable',
          detail:
            'Cannot decrypt the provision secret with the keys of this deployment.',
        };
      }

      throw error;
    }
  }

  private platformPool(): PlatformPoolSettings {
    const platform = this.settings.platformPool;

    if (!platform) {
      throw new InconsistentStateError(
        'runner pool',
        'was started as the platform pool while the deployment sets no platform provisioner',
      );
    }

    return platform;
  }

  private pushAccessOf(pool: RunnerPool): PushAccess {
    const access = pool.provision;

    if (!access) {
      throw new InconsistentStateError(
        'runner pool',
        'was started for provisioning while it is pulled from',
      );
    }

    return access;
  }

  private async resolveEgress(
    pool: RunnerPool,
    reference: EgressReference | null,
  ): Promise<ResolvedEgress> {
    if (!reference) {
      return { outcome: 'found', url: null };
    }

    const platform = this.settings.platformEgress;
    const named = reference.egressId
      ? await this.egresses.find(reference.egressId)
      : null;
    const availability = egressAvailability(reference, {
      workspaceId: pool.workspaceId,
      named,
      platformStored: platform !== null,
    });

    if (availability === 'no-platform-egress') {
      return {
        outcome: 'unusable',
        detail:
          'Runner pool names the platform egress. This deployment has no platform egress.',
      };
    }

    if (availability === 'not-in-workspace') {
      return {
        outcome: 'unusable',
        detail: `Runner pool names egress ${reference.value}. This egress doesn’t exist in the pool’s workspace.`,
      };
    }

    return { outcome: 'found', url: named?.url ?? platform?.url ?? null };
  }

  private async takesRun(
    entering: Entering | null,
    at: Date,
  ): Promise<boolean> {
    if (!entering) {
      return true;
    }

    const sandbox = await this.sandboxes.find(entering.sandbox);
    const host = sandbox ? await this.hosts.find(entering.host) : null;

    return !!sandbox && !!host && sandbox.takesRunOn(host, at);
  }

  private beganThroughTrust(
    id: RunnerTrustId,
    mode: PoolMode,
    at: Date,
    starting: Starting,
    entering: Entering | null,
  ): Promise<Began<RunnerTrust>> {
    return this.transaction.inTransaction(async () => {
      if (!(await this.takesRun(entering, at))) {
        return { outcome: 'full' };
      }

      const trust = await this.trusts.find(id);

      if (trust?.capacity(mode) !== 'open') {
        return { outcome: 'gone' };
      }

      await this.runners.add(starting(trust));

      return { outcome: 'began', through: trust };
    });
  }

  private beganThroughPool<Refusal = never>(
    id: PoolId,
    mode: PoolMode,
    at: Date,
    starting: (through: RunnerPool) => Runner,
    entering: Entering | null = null,
    refusal: (pool: RunnerPool) => Refusal | null = () => null,
  ): Promise<Began<RunnerPool> | Refusal> {
    return this.transaction.inTransaction(async () => {
      const pool = await this.pools.findForStart(id);

      if (
        !pool ||
        (mode === 'push' &&
          !pool.canProvision(this.settings.platformPool !== null))
      ) {
        return { outcome: 'gone' };
      }

      const refused = refusal(pool);

      if (refused !== null) {
        return refused;
      }

      if (!(await this.takesRun(entering, at))) {
        return { outcome: 'full' };
      }

      const occupancy = await occupancyOf(
        this.runners,
        this.placements,
        pool.id,
        at,
      );
      const capacity = pool.capacity(
        mode,
        entering ? occupancy.entering(entering.sandbox) : occupancy,
      );

      if (capacity !== 'open') {
        return { outcome: capacity };
      }

      await this.runners.add(starting(pool));

      return { outcome: 'began', through: pool };
    });
  }
}
