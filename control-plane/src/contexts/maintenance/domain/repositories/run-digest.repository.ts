import type {
  RunAttempt,
  RunDigest,
  StoredRunDigest,
} from '@maintenance/domain/aggregates/run-digest.aggregate';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const RUN_DIGESTS = Symbol('MAINTENANCE_RUN_DIGESTS');

export interface RunDigestRepository {
  add(digest: RunDigest): Promise<void>;
  save(digest: RunDigest): Promise<void>;
  storedOf(
    attempts: readonly RunAttempt[],
  ): Promise<ReadonlyMap<string, StoredRunDigest>>;
  recordedBefore(cutoff: Date, max: number): Promise<StoredRunDigest[]>;
  ofTask(taskId: TaskId): Promise<StoredRunDigest[]>;
  ofTeam(teamId: TeamId): Promise<StoredRunDigest[]>;
  ofWorkspace(workspaceId: WorkspaceId): Promise<StoredRunDigest[]>;
  remove(digest: StoredRunDigest): Promise<void>;
}
