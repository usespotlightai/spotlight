import type { Correction } from '@maintenance/domain/aggregates/correction.aggregate';
import type { CorrectionId } from '@maintenance/domain/value-objects/correction-id.vo';
import type {
  CorrectionWithoutRun,
  CorrectionsWithoutRunOf,
} from '@maintenance/domain/value-objects/correction-without-run';
import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const CORRECTIONS = Symbol('CORRECTIONS');

export interface CorrectionRepository {
  ofTask(taskId: TaskId): Promise<Correction[]>;
  ofTasks(taskIds: readonly TaskId[]): Promise<Correction[]>;
  withKey(taskId: TaskId, key: string): Promise<Correction | null>;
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
  // Of these runs, those a person corrected: as countAtStation, but a message not yet classified counts too.
  runsCorrectedAmong(runIds: readonly RunId[]): Promise<RunId[]>;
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
  // Keeps a correction no run could take, once per task and key.
  addWithoutRun(said: CorrectionWithoutRun): Promise<void>;
  countWithoutRunOnLine(lineId: LineId, from: Date, to: Date): Promise<number>;
  removeWithoutRun(of: CorrectionsWithoutRunOf): Promise<void>;
}
