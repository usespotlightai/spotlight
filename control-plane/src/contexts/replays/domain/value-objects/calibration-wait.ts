import type { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import type { RunnerImage } from '@shared-kernel/domain/value-objects/runner-image.vo';

// What a calibration's queued runs do: judge a run, or replay a task.
export const CALIBRATION_WORK = ['judging', 'replay'] as const;

export type CalibrationWork = (typeof CALIBRATION_WORK)[number];

// What keeps a queued run from starting, as Runs says it.
export const CALIBRATION_WAIT_REASONS = [
  'hosts-offline',
  'image-unavailable',
  'no-default-image',
  'harness-unavailable',
  'platform-pool-not-allowed',
  'platform-pool-disabled',
  'no-pool-keeps-its-working-copies',
  'no-pool-matches',
  'usage-limit',
  'rejected-credential',
] as const;

export type CalibrationWaitReason = (typeof CALIBRATION_WAIT_REASONS)[number];

// A queued run that cannot start until something changes: why, and since when.
export interface StuckRun {
  readonly itsTurn: false;
  readonly reason: CalibrationWaitReason;
  readonly since: Date;
  // The hosts that could take it, set while none of them reports in.
  readonly quiet: {
    readonly hosts: readonly string[];
    readonly since: Date | null;
  } | null;
  readonly image: RunnerImage | null;
  // Until when its harness is held.
  readonly until: Date | null;
  // The harness that is held, or that no online host has in the run's image.
  readonly harness: HarnessId | null;
}

// A queued run of a calibration: it only waits its turn, or it cannot start.
export type QueuedRunStanding = { readonly itsTurn: true } | StuckRun;

// What keeps a calibration from going on, and which of its work that is.
export interface CalibrationWait {
  readonly work: CalibrationWork;
  readonly run: StuckRun;
}
