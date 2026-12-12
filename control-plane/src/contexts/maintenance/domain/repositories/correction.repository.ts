import type { Correction } from '@maintenance/domain/aggregates/correction.aggregate';
import type { OutsideCause } from '@maintenance/domain/services/outside-cause';
import type { CorrectionId } from '@maintenance/domain/value-objects/correction-id.vo';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const CORRECTIONS = Symbol('CORRECTIONS');

// A correction whose outside cause is unread, with the cause once found while a pattern held it.
export interface UnreadCause {
  readonly correction: Correction;
  readonly found: OutsideCause | null;
}

export interface CorrectionRepository {
  ofTask(taskId: TaskId): Promise<Correction[]>;
  ofTasks(taskIds: readonly TaskId[]): Promise<Correction[]>;
  withKey(taskId: TaskId, key: string): Promise<Correction | null>;
  // The corrections of any task of the workspace with this key, as a review's on its task.
  withKeyIn(workspaceId: WorkspaceId, key: string): Promise<Correction[]>;
  awaitingAgentPush(taskId: TaskId): Promise<Correction[]>;
  find(ids: readonly CorrectionId[]): Promise<Correction[]>;
  // Counts only the corrections for which Correction.faultsItsRun holds.
  countAtStation(stationId: string, from: Date, to: Date): Promise<number>;
  // The runs those corrections fault, each once.
  correctedRunsAtStation(
    stationId: string,
    from: Date,
    to: Date,
  ): Promise<number>;
  ofRuns(runIds: readonly RunId[]): Promise<Correction[]>;
  add(correction: Correction): Promise<void>;
  save(correction: Correction): Promise<void>;
  ofLine(lineId: LineId): Promise<Correction[]>;
  ofTeam(teamId: TeamId): Promise<Correction[]>;
  ofWorkspace(workspaceId: WorkspaceId): Promise<Correction[]>;
  remove(correction: Correction): Promise<void>;
  // Corrections recorded before they went to the run that wrote what they are about, the oldest first, from after the given one.
  unattributed(
    limit: number,
    after: Pick<Correction, 'at' | 'id'> | null,
  ): Promise<Correction[]>;
  attributed(ids: readonly CorrectionId[]): Promise<void>;
  // Queues corrections that went to another run, so their patterns follow them.
  attributeAgain(ids: readonly CorrectionId[]): Promise<void>;
  // Corrections whose outside cause is unread by commit order and due by `now`, the oldest first, from after the given one.
  causeUnread(
    limit: number,
    after: Pick<Correction, 'at' | 'id'> | null,
    now: Date,
  ): Promise<UnreadCause[]>;
  // Of these corrections, those whose cause is being read, not put off until GitHub can say.
  causeBeingRead(ids: readonly CorrectionId[]): Promise<ReadonlySet<string>>;
  causeFound(id: CorrectionId, cause: OutsideCause): Promise<void>;
  // GitHub could not say: the cause stays unread, and is read again at `at`.
  causeUnreadUntil(id: CorrectionId, at: Date): Promise<void>;
  causeRead(ids: readonly CorrectionId[]): Promise<void>;
  readCauseLater(id: CorrectionId): Promise<void>;
  // Queues a cause already known, so the patterns holding the correction let it go once they may.
  causeKnown(id: CorrectionId, cause: OutsideCause): Promise<void>;
}
