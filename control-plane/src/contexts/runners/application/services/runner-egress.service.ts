import type { WorkspaceReaderPort } from '@identity/application/ports/workspace-reader.port';
import type { PlatformEgressSettings } from '@runners/application/ports/platform-egress-settings.port';
import type { PlatformSetup } from '@runners/application/ports/platform-setup.port';
import type {
  EgressAuthentication,
  RunnerEgressPort,
  SharedEgress,
  SharedEgressAuthentication,
} from '@runners/application/ports/runner-egress.port';
import { reviseRunner } from '@runners/application/services/runner-revisions';
import type { Runner } from '@runners/domain/aggregates/runner.aggregate';
import type { EgressRepository } from '@runners/domain/repositories/egress.repository';
import type { RunnerPoolRepository } from '@runners/domain/repositories/runner-pool.repository';
import type { RunnerRepository } from '@runners/domain/repositories/runner.repository';
import {
  type EgressAvailability,
  egressAvailability,
} from '@runners/domain/services/egress-naming';
import { sameHash } from '@runners/domain/services/same-hash';
import {
  authorizesSharedEgress,
  type SharedEgressUse,
  usesSharedEgress,
} from '@runners/domain/services/shared-egress-authorization';
import { EgressReference } from '@runners/domain/value-objects/egress-reference.vo';
import type { RunnerWork } from '@runners/domain/value-objects/runner-work.vo';
import type { TokenIssuer } from '@shared-kernel/application/ports/token-issuer.port';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { TokenHash } from '@shared-kernel/domain/value-objects/token-hash.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export class RunnerEgress implements RunnerEgressPort {
  constructor(
    private readonly runners: RunnerRepository,
    private readonly tokens: TokenIssuer,
    private readonly egresses: EgressRepository,
    private readonly pools: RunnerPoolRepository,
    private readonly workspaces: WorkspaceReaderPort,
    private readonly platform: PlatformEgressSettings | null,
    private readonly setup: Pick<PlatformSetup, 'platformPoolSet'>,
  ) {}

  async authenticate(
    token: string | undefined,
    at: Date,
  ): Promise<EgressAuthentication | null> {
    if (!nonEmpty(token)) {
      return null;
    }

    const runner = await this.runners.findByEgressTokenHash(
      TokenHash.of(this.tokens.hash(token)),
    );
    const work = runner?.authenticateEgressToken(at);

    return runner && work
      ? {
          runnerId: runner.id.value,
          workspaceId: runner.workspaceId.value,
          work: { kind: work.kind, id: work.id },
        }
      : null;
  }

  async sharedWith(token: string | undefined): Promise<SharedEgress | null> {
    if (!nonEmpty(token)) {
      return null;
    }

    const hash = TokenHash.of(this.tokens.hash(token));

    if (this.platform && sameHash(this.platform.tokenHash, hash)) {
      return { egressId: EgressReference.platform().value };
    }

    const egress = await this.egresses.findByTokenHash(hash);

    return egress?.isServing &&
      (await this.workspaces.isOpen(egress.workspaceId))
      ? { egressId: egress.id.value }
      : null;
  }

  authorizeRunner(
    egress: SharedEgress,
    proxyCredential: string,
    at: Date,
  ): Promise<SharedEgressAuthentication | null> {
    return this.resolveRunner(
      egress,
      proxyCredential,
      (runner) => (runner.isAlive(at) ? { work: runner.work } : null),
      (use) => authorizesSharedEgress(use, this.setup.platformPoolSet),
    );
  }

  // Spotlight refused the egress that a runner presented this proxy credential to.
  async refused(proxyCredential: string, at: Date): Promise<void> {
    if (!proxyCredential) {
      return;
    }

    const runner = await this.runners.findByProxyCredentialHash(
      TokenHash.of(this.tokens.hash(proxyCredential)),
    );

    if (runner) {
      await reviseRunner(this.runners, runner.id, (found) =>
        found.egressRefused(at),
      );
    }
  }

  // The records say what the runner already did, so Spotlight takes them also once it does not authorize the runner any more.
  runnerForConnectionRecords(
    egress: SharedEgress,
    proxyCredential: string,
    at: Date,
  ): Promise<SharedEgressAuthentication | null> {
    return this.resolveRunner(
      egress,
      proxyCredential,
      (runner) => {
        const work = runner.workForConnectionRecords(at);

        return work ? { work } : null;
      },
      usesSharedEgress,
    );
  }

  private async resolveRunner(
    egress: SharedEgress,
    proxyCredential: string,
    workOf: (runner: Runner) => { work: RunnerWork | null } | null,
    accepts: (use: SharedEgressUse) => boolean,
  ): Promise<SharedEgressAuthentication | null> {
    if (!proxyCredential) {
      return null;
    }

    const runner = await this.runners.findByProxyCredentialHash(
      TokenHash.of(this.tokens.hash(proxyCredential)),
    );
    const active = runner ? workOf(runner) : null;
    const poolId = active ? runner?.source.poolId : null;
    const pool = poolId ? await this.pools.find(poolId) : null;
    const through = EgressReference.of(egress.egressId);

    if (
      !runner ||
      !active ||
      !accepts({
        runner,
        pool,
        through,
        availability: await this.availabilityIn(through, runner.workspaceId),
      })
    ) {
      return null;
    }

    const { work } = active;

    return {
      egressId: through.value,
      runnerId: runner.id.value,
      workspaceId: runner.workspaceId.value,
      work: work ? { kind: work.kind, id: work.id } : null,
    };
  }

  private async availabilityIn(
    through: EgressReference,
    workspaceId: WorkspaceId,
  ): Promise<EgressAvailability> {
    const named = through.egressId
      ? await this.egresses.find(through.egressId)
      : null;

    return egressAvailability(through, {
      workspaceId,
      named,
      platformStored: this.platform !== null,
    });
  }
}
