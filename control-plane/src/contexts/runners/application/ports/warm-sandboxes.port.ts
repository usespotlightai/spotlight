import type { WorkingCopyRequirementParts } from '@shared-kernel/domain/value-objects/working-copy-requirement.vo';

export const WARM_SANDBOXES = Symbol('WARM_SANDBOXES');

export interface WarmSandboxOrder {
  readonly workspaceId: string;
  readonly lineId: string;
  readonly placement: {
    readonly labelGroups: readonly (readonly string[])[];
    readonly image: string | null;
    readonly workingCopies: WorkingCopyRequirementParts;
  };
  readonly checkouts: readonly {
    readonly path: string;
    readonly setup: string | null;
  }[];
  readonly fingerprint: string;
}

export interface KeptWarmSandbox {
  readonly id: string;
  readonly workspaceId: string;
  readonly lineId: string;
  readonly fingerprint: string;
  readonly placed: boolean;
}

export interface LostWarmSandbox {
  readonly lineId: string;
  readonly fingerprint: string;
}

export interface WarmSandboxesPort {
  kept(): Promise<readonly KeptWarmSandbox[]>;

  lostSince(cutoff: Date): Promise<readonly LostWarmSandbox[]>;

  request(order: WarmSandboxOrder, at: Date): Promise<void>;

  retire(sandboxId: string): Promise<void>;
}
