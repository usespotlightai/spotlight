import type { Correction } from '@maintenance/domain/aggregates/correction.aggregate';
import type { OutsideCause } from '@maintenance/domain/services/outside-cause';
import type { CorrectionId } from '@maintenance/domain/value-objects/correction-id.vo';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const CORRECTIONS = Symbol('CORRECTIONS');

// Which correction it is and not what it holds, so that one that cannot be read holds up no other.
export type QueuedCorrection = Pick<
  Correction,
  'id' | 'at' | 'workspaceId' | 'teamId' | 'lineId' | 'taskId' | 'source'
>;

// A correction whose outside cause is unread, with the cause once found while a pattern held it, and how many times GitHub could not say.
export interface UnreadCause {
  readonly correction: QueuedCorrection;
  readonly found: OutsideCause | null;
  readonly unknownReads: number;
}

export interface RestingCauses {
  readonly corrections: readonly string[];
  readonly workspaces: readonly string[];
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
  ofRuns(runIds: readonly RunId[]): Promise<Correction[]>;
  add(correction: Correction): Promise<void>;
  save(correction: Correction): Promise<void>;
  ofLine(lineId: LineId): Promise<Correction[]>;
  ofTeam(teamId: TeamId): Promise<Correction[]>;
  ofWorkspace(workspaceId: WorkspaceId): Promise<Correction[]>;
  remove(correction: Correction): Promise<void>;
  // Corrections recorded before they went to the run that wrote what they are about, the oldest first, from after the given one, but none of the lines left out.
  unattributed(
    limit: number,
    after: Pick<Correction, 'at' | 'id'> | null,
    exceptLines: readonly string[],
  ): Promise<QueuedCorrection[]>;
  attributed(ids: readonly CorrectionId[]): Promise<void>;
  // Queues corrections that went to another run, so their patterns follow them.
  attributeAgain(ids: readonly CorrectionId[]): Promise<void>;
  // Corrections whose outside cause is unread by commit order and due by `now`, the oldest first, from after the given one. One whose cause Spotlight stopped asking for is not, nor is one that rests: a correction, or a workspace whose GitHub would have to be asked.
  causeUnread(
    limit: number,
    after: Pick<Correction, 'at' | 'id'> | null,
    now: Date,
    resting: RestingCauses,
  ): Promise<UnreadCause[]>;
  // Of these corrections, those whose cause is being read, not put off until GitHub can say.
  causeBeingRead(ids: readonly CorrectionId[]): Promise<ReadonlySet<string>>;
  causeFound(id: CorrectionId, cause: OutsideCause): Promise<void>;
  // Read again at `at`. Nothing changes when the cause is no longer the one `found` before, as once the correction was retracted meanwhile.
  causeUnreadUntil(
    id: CorrectionId,
    found: OutsideCause | null,
    at: Date,
  ): Promise<void>;
  // GitHub could not say whether the base moved under its run: counted, and read again at `at`. Nothing changes when another pass counted since this one saw `readsBefore`, as both read at the same time.
  causeUnknownUntil(
    id: CorrectionId,
    readsBefore: number,
    at: Date,
  ): Promise<void>;
  // GitHub could not say often enough that Spotlight stops asking: the cause is unknown from `at`. Nothing changes when another pass counted since this one saw `readsBefore`.
  causeUnknown(id: CorrectionId, readsBefore: number, at: Date): Promise<void>;
  // Of these corrections, those whose cause Spotlight stopped asking GitHub for.
  causeUnknownOf(ids: readonly CorrectionId[]): Promise<ReadonlySet<string>>;
  // No cause outside the run was found, so nothing is left to read. Nothing changes when one was found meanwhile, as a retraction.
  causeNotFound(id: CorrectionId): Promise<void>;
  causeRead(ids: readonly CorrectionId[]): Promise<void>;
  readCauseLater(id: CorrectionId): Promise<void>;
  // Queues a cause already known, so the patterns holding the correction let it go once they may.
  causeKnown(id: CorrectionId, cause: OutsideCause): Promise<void>;
}
