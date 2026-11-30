import type { RunDigest } from '@maintenance/domain/aggregates/run-digest.aggregate';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';

export interface RunIdentity {
  readonly runId: RunId;
  readonly taskId: TaskId;
  readonly beganAt: Date;
}

export interface RecordedRun extends RunIdentity {
  readonly agentFingerprint: string | null;
  readonly attempts: readonly number[];
  readonly digests: readonly RunDigest[];
}

export interface DigestCap {
  readonly most: number;
  readonly of: 'runs';
}

interface RecordedRunsCut {
  readonly cap: DigestCap;
  readonly completeSince: Date;
}

export interface RecordedRunsRead {
  readonly runs: readonly RecordedRun[];
  readonly cut: RecordedRunsCut | null;
}

export interface ReadRun {
  readonly beganAt: Date;
  readonly attempts: number;
  readonly unread: number;
}

export type UsageDigestRead<Item> =
  | {
      readonly kind: 'read';
      readonly runs: readonly ReadRun[];
      readonly items: readonly Item[];
    }
  | { readonly kind: 'cut'; readonly cap: DigestCap }
  | { readonly kind: 'undigested' };
