import type { RunnerClaimantsPort } from '@runners/application/ports/runner-claimants.port';
import type { LeasedWork } from '@runners/application/ports/runners.port';
import type { FetchedEgressSecrets } from '@runs/application/dto/egress-secrets.dto';
import type { SandboxHostsPort } from '@runs/application/ports/sandbox-hosts.port';
import type { Run } from '@runs/domain/aggregates/run.aggregate';
import type { RunRepository } from '@runs/domain/repositories/run.repository';
import type { RunAttempt } from '@runs/domain/value-objects/run-attempt.vo';
import type { BoundSecretsPort } from '@secrets/application/ports/bound-secrets.port';
import type { RunGrantsPort } from '@secrets/application/ports/run-grants.port';
import type { RunSecretFetchesPort } from '@secrets/application/ports/run-secret-fetches.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';

export interface EgressAuthorized {
  readonly runnerId: string;
  readonly workspaceId: string;
  readonly work: LeasedWork | null;
  readonly sharedEgress: string | null;
}

export interface RunLeasedByRunner {
  readonly run: Run;
  readonly attempt: RunAttempt;
  readonly injectedSecrets: readonly string[];
}

const NOT_ALLOWED =
  'The operator of this deployment does not let the platform pool use secrets now.';

export class EgressSecretFetches {
  constructor(
    private readonly runs: RunRepository,
    private readonly runSecretFetches: RunSecretFetchesPort,
    private readonly grants: RunGrantsPort,
    private readonly hosts: SandboxHostsPort,
    private readonly claimants: RunnerClaimantsPort,
    private readonly boundSecrets: BoundSecretsPort,
    private readonly transaction: TransactionPort,
  ) {}

  async fetchFor(
    authorized: EgressAuthorized,
    recipient: string,
  ): Promise<FetchedEgressSecrets> {
    const nothingInjected: FetchedEgressSecrets = {
      outcome: 'fetched',
      runId: null,
      extraAllowedHosts: this.hosts.hosts(),
      bound: [],
      secrets: [],
      denied: [],
    };

    if (authorized.work?.kind !== 'run') {
      return nothingInjected;
    }

    const runId = RunId.of(authorized.work.id);
    const runner = RunnerId.of(authorized.runnerId);
    const leased = await this.leasedBy(runId, runner, authorized.workspaceId);

    if (!leased) {
      return nothingInjected;
    }

    if (leased.injectedSecrets.length === 0) {
      return { ...nothingInjected, runId: runId.value };
    }

    // The operator can take the permission away while the run goes on. The run keeps its hosts, so that egress says why it sends no secret there.
    if (!(await this.mayInjectFor(leased, runner))) {
      return this.notAllowed(leased, nothingInjected);
    }

    const fetched = await this.runSecretFetches.fetchSecrets(
      {
        workspaceId: authorized.workspaceId,
        runId: runId.value,
        attempt: leased.attempt.number,
        injectedSecrets: leased.injectedSecrets,
        recipient,
        sharedEgress: authorized.sharedEgress,
      },
      (record) => this.whileHeld(leased, runner, record),
    );
    const current = await this.runs.findById(runId);

    if (fetched === null || !current?.isStillOn(leased.attempt, runner)) {
      // On the same attempt another runner fetches for itself, and its egress may have fetched already.
      if (!current?.isOpenOn(leased.attempt)) {
        await this.grants.leaseLost({
          workspaceId: authorized.workspaceId,
          runId: runId.value,
          attempt: leased.attempt.number,
        });
      }

      return nothingInjected;
    }

    // The operator may have taken the permission away while the values were read.
    if (!(await this.mayInjectFor(leased, runner))) {
      return this.notAllowed(leased, nothingInjected);
    }

    return {
      ...nothingInjected,
      runId: runId.value,
      bound: [...new Set(fetched.secrets.map((each) => each.host))].sort(),
      ...fetched,
    };
  }

  // A runner gives a run back, or loses it, before this or after it: never while the fetch is recorded.
  private whileHeld(
    leased: RunLeasedByRunner,
    runner: RunnerId,
    record: () => Promise<void>,
  ): Promise<boolean> {
    return this.transaction.inTransaction(async () => {
      const held = await this.runs.findLocked(leased.run.id);

      if (!held?.isStillOn(leased.attempt, runner)) {
        return false;
      }

      await record();
      return true;
    });
  }

  private async notAllowed(
    { run, injectedSecrets }: RunLeasedByRunner,
    nothingInjected: FetchedEgressSecrets,
  ): Promise<FetchedEgressSecrets> {
    return {
      ...nothingInjected,
      runId: run.id.value,
      bound: await this.hostsOf(run.workspaceId.value, injectedSecrets),
      denied: injectedSecrets.map((secret) => ({
        secret,
        reason: NOT_ALLOWED,
      })),
    };
  }

  // Whether egress may inject the secrets of the run now.
  async mayInjectFor(
    leased: RunLeasedByRunner,
    runner: RunnerId,
  ): Promise<boolean> {
    return (
      leased.injectedSecrets.length === 0 ||
      (await this.claimants.mayUseSecrets(runner))
    );
  }

  private async hostsOf(
    workspaceId: string,
    secrets: readonly string[],
  ): Promise<readonly string[]> {
    const bound = await this.boundSecrets.boundIn(workspaceId, secrets);

    return [
      ...new Set(
        bound.flatMap((each) => each.bindings.map(({ host }) => host)),
      ),
    ].sort();
  }

  async leasedBy(
    runId: RunId,
    runner: RunnerId,
    workspaceId: string,
  ): Promise<RunLeasedByRunner | null> {
    const run = await this.runs.findById(runId);

    return run?.workspaceId.value === workspaceId && run.isLeasedBy(runner)
      ? {
          run,
          attempt: run.attempt,
          injectedSecrets: run
            .injectedSecretsFor(runner)
            .map((each) => each.value),
        }
      : null;
  }

  async attemptClaimedBy(
    runId: RunId,
    runner: RunnerId,
    workspaceId: string,
  ): Promise<RunAttempt | null> {
    const run = await this.runs.findById(runId);

    return run?.workspaceId.value === workspaceId
      ? run.attemptClaimedBy(runner)
      : null;
  }
}
