import type { ProvisionCallFailureKind } from '@runners/application/ports/provision-calls.port';
import type { CredentialSourceRef } from '@runners/application/ports/runner-authenticator.port';
import type { ProvisionFailureKind } from '@shared-kernel/domain/value-objects/provision-failure.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';

export const RUNNERS = Symbol('RUNNERS');

export interface LeasedWork {
  readonly kind: 'run' | 'check' | 'diff';
  readonly id: string;
}

export type WorkToProvision =
  | { readonly kind: 'run'; readonly id: string }
  | {
      readonly kind: 'check';
      readonly id: string;
      readonly runId: RunId | null;
    }
  | { readonly kind: 'diff'; readonly id: string };

export type StartedRunner =
  | {
      readonly outcome: 'started';
      readonly runnerId: RunnerId;
      readonly token: string;
      readonly egressToken: string;
    }
  | { readonly outcome: 'full' }
  | { readonly outcome: 'gone' }
  | { readonly outcome: 'host-unreported' }
  | {
      readonly outcome: 'host-outdated';
      readonly release: string;
      readonly minimum: string;
    }
  | { readonly outcome: 'image-unreported' };

export interface ProvisionRequest {
  readonly poolId: string;
  readonly runnerId: RunnerId;
  readonly work: WorkToProvision;
  readonly tags: Readonly<Record<string, string>>;
  readonly labels: readonly string[];
  readonly image: string | null;
  // Egress injects secrets for the work, or its sandbox gets their real values. Only the first needs egress.
  readonly usesSecrets: boolean;
  readonly needsEgress: boolean;
  readonly claimBy: Date;
}

export type ProvisionedRunner =
  | { readonly outcome: 'provisioned' }
  | { readonly outcome: 'full' }
  | { readonly outcome: 'not-ready' }
  | { readonly outcome: 'gone' }
  | {
      readonly outcome: 'failed';
      readonly kind:
        | ProvisionCallFailureKind
        | Extract<ProvisionFailureKind, 'unusable'>;
      readonly detail: string;
    };

export interface RunnersPort {
  start(
    source: CredentialSourceRef,
    host: string,
    image: string,
    at: Date,
    claimBy: Date,
    into?: string | null,
  ): Promise<StartedRunner>;

  reports(source: CredentialSourceRef, host: string): Promise<boolean>;

  // Whether the host is another pool's or trust's. A host that was deleted is nobody's.
  isAnothersHost(source: CredentialSourceRef, host: string): Promise<boolean>;

  provision(request: ProvisionRequest, at: Date): Promise<ProvisionedRunner>;

  claim(runnerId: RunnerId, work: LeasedWork, at: Date): Promise<void>;

  release(runnerId: RunnerId, at: Date): Promise<void>;

  reservationDropped(runnerId: RunnerId, at: Date): Promise<void>;

  egressRefused(runnerId: RunnerId): Promise<boolean>;

  // Ends the runner of the work whose lease ended. Null ends every runner of the work.
  workEnded(work: LeasedWork, at: Date, by: RunnerId | null): Promise<void>;
}
