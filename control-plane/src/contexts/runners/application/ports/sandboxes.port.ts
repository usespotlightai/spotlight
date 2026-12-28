import type { WorkingCopyStoreContract } from '@runners/application/contracts/working-copy-store.contract';
import type { SandboxStatus } from '@runners/domain/aggregates/sandbox.aggregate';
import type { RunnerOffer } from '@shared-kernel/domain/value-objects/runner-offer.vo';

export const SANDBOXES = Symbol('SANDBOXES');

export interface SandboxForRun {
  readonly workspaceId: string;
  readonly key: string | null;
  readonly line: string | null;
  readonly lineFingerprint: string | null;
  readonly hostId: string;
  readonly runId: string;
  readonly attempt: number;
}

// workingCopies is where the host opens the sandbox's working copy, and the base it opens it from.
export interface StartedSandbox {
  readonly id: string;
  readonly token: string;
  readonly workingCopies: WorkingCopyStoreContract | null;
}

export type SandboxTakingRuns =
  | {
      readonly id: string;
      readonly workspaceId: string;
      readonly key: string;
    }
  | {
      readonly id: string;
      readonly workspaceId: string;
      readonly warmFor: string;
      readonly fingerprint: string;
    };

export interface WarmStart {
  readonly line: string;
  readonly checkouts: readonly {
    readonly path: string;
    readonly setup: string | null;
  }[];
  readonly base: {
    readonly name: string;
    readonly from: string | null;
  } | null;
}

export interface StartedWarmSandbox extends StartedSandbox {
  readonly warm: WarmStart;
}

export interface ReadyWarmSandbox {
  readonly id: string;
  readonly line: string;
  readonly fingerprint: string;
}

export interface OpenedSandbox {
  readonly id: string;
  readonly state: SandboxStatus;
}

export interface RequestedSandbox {
  readonly id: string;
  readonly key: string;
}

export interface AuthenticatedSandbox {
  readonly id: string;
  readonly workspaceId: string;
  readonly key: string | null;
  readonly open: boolean;
}

export interface SandboxesPort {
  // Null while another run works in the open sandbox of its key: it waits for that one.
  holdForRun(run: SandboxForRun, at: Date): Promise<StartedSandbox | null>;

  takingRuns(
    sandboxId: string,
    hostId: string,
  ): Promise<SandboxTakingRuns | null>;

  holdInSandbox(
    sandboxId: string,
    run: SandboxForRun,
    at: Date,
  ): Promise<boolean>;

  imageUpdatedSince(
    hostId: string,
    image: string,
    madeFrom: string,
  ): Promise<boolean>;

  lostItsImage(
    sandboxId: string,
    hostId: string,
    image: string,
  ): Promise<boolean>;

  liveKeysIn(workspaceId: string, at: Date): Promise<readonly string[]>;

  // With the attempt that left, it keeps what a later attempt holds.
  releaseRun(runId: string, at: Date, attempt?: number): Promise<void>;

  retireRun(runId: string, at: Date): Promise<void>;

  holdArchive(
    sandboxId: string,
    runId: string,
    attempt: number,
    at: Date,
  ): Promise<boolean>;

  renewArchive(
    sandboxId: string,
    runId: string,
    attempt: number,
    at: Date,
  ): Promise<boolean>;

  releaseArchive(
    sandboxId: string,
    runId: string,
    attempt: number,
    at: Date,
  ): Promise<void>;

  archivedAttemptOf(
    sandboxId: string,
    runId: string,
    at: Date,
  ): Promise<number | null>;

  open(workspaceId: string, key: string, at: Date): Promise<OpenedSandbox>;

  requestedIn(workspaceId: string): Promise<readonly RequestedSandbox[]>;

  startRequested(
    sandboxId: string,
    hostId: string,
    at: Date,
  ): Promise<StartedSandbox | null>;

  drain(sandboxId: string): Promise<void>;

  requestedWarmIn(workspaceId: string): Promise<readonly string[]>;

  startWarm(
    sandboxId: string,
    hostId: string,
    offer: RunnerOffer,
    at: Date,
  ): Promise<StartedWarmSandbox | null>;

  readyWarmIn(
    workspaceId: string,
    at: Date,
  ): Promise<readonly ReadyWarmSandbox[]>;

  adoptForRun(
    sandboxId: string,
    run: SandboxForRun,
    at: Date,
  ): Promise<boolean>;

  authenticate(token: string | undefined): Promise<AuthenticatedSandbox | null>;
}
