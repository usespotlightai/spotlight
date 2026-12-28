import type {
  RecordedRunUsage,
  UsingRun,
} from '@runs/domain/entities/recorded-run-usage.entity';
import type {
  AttemptReading,
  RunUsage,
  UnknownRunUsage,
} from '@runs/domain/value-objects/run-usage.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

export const RUN_USAGE_WRITER = Symbol('RUN_USAGE_WRITER');

export interface UsageReadings {
  readonly run: UsingRun;
  readonly readings: () => readonly AttemptReading[];
}

export interface RecordedUsage {
  readonly run: UsingRun;
  readonly usage: RunUsage;
}

export interface DueRun {
  readonly runId: RunId;
  readonly attempts: number;
}

export interface RecordedRuns {
  readonly runs: readonly RunId[];
  readonly next: string | null;
}

export type UsageRecording = 'recorded' | 'not-ended' | 'unknown-run';

export type BeforeUsage<T> =
  | { readonly recorded: true }
  | { readonly recorded: false; readonly done: T };

export interface RunUsageWriterPort {
  record(
    runId: RunId,
    usageOf: (read: UsageReadings) => RecordedRunUsage,
  ): Promise<UsageRecording>;

  // As `record`, but a failure leaves the transaction that it runs in whole.
  recordApart(
    runId: RunId,
    usageOf: (read: UsageReadings) => RecordedRunUsage,
  ): Promise<UsageRecording>;

  // The ended runs without usage that the same chat or task started before this run, oldest first.
  earlierDueOf(runId: RunId): Promise<readonly RunId[]>;

  recordUnread(
    runId: RunId,
    usageOf: (run: UsingRun) => RecordedRunUsage,
  ): Promise<UsageRecording>;

  recordUnannounced(
    runId: RunId,
    usage: UnknownRunUsage,
  ): Promise<UsageRecording>;

  beforeUsageRecorded<T>(
    runId: RunId,
    work: () => Promise<T>,
  ): Promise<BeforeUsage<T>>;

  noteDue(runId: RunId, at: Date): Promise<void>;

  sweepEndedWithoutUsage(
    at: Date,
    overlapMs: number,
    max: number,
  ): Promise<number>;

  leaseDue(
    notedBefore: Date,
    at: Date,
    max: number,
  ): Promise<readonly DueRun[]>;

  recordedSince(
    since: Date,
    after: string | null,
    max: number,
  ): Promise<RecordedRuns>;

  announce(
    runId: RunId,
    usageOf: (recorded: RecordedUsage) => RecordedRunUsage,
  ): Promise<boolean>;
}
