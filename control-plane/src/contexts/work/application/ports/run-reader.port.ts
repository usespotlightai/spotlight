import type {
  RunnerSourceFact,
  RunWaitFact,
} from '@runs/application/ports/run-facts.port';
import type { Page } from '@shared-kernel/application/dto/page.dto';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { SearchWords } from '@shared-kernel/domain/value-objects/search-words.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { PageRequest } from '@work/application/dto/page.dto';
import type { AttachmentSummary } from '@work/application/ports/attachment-reader.port';
import type {
  InboxFoldedVisit,
  InboxNote,
} from '@work/application/ports/inbox-reader.port';
import type { RunsInWorkspace } from '@work/application/ports/viewed-runs';
import type { ReviewState } from '@work/domain/services/conversations';
import type {
  MessageAddress,
  MessagedTask,
} from '@work/domain/services/message-effect';
import type { StoppableRun } from '@work/domain/services/run-stop-policy';
import type { RunDriver } from '@work/domain/value-objects/dispatch-subject';
import type { Progress } from '@work/domain/value-objects/progress';
import type { StationConfigParts } from '@work/domain/value-objects/station-config.vo';
import type { TaskRunState } from '@work/domain/value-objects/task-run-state';

interface TaskMovePerson {
  readonly id: string;
  readonly name: string;
  readonly image: string | null;
}

export interface TaskMoveSummary {
  readonly position: number;
  readonly at: Date;
  readonly move: {
    readonly to: string;
    readonly by: string;
    readonly who: string | null;
    readonly why: string | null;
  };
  readonly station: string | null;
  readonly person: TaskMovePerson | null;
}

export interface RunReview {
  readonly state: ReviewState;
  readonly conversationId: string;
}

export interface RunStationSummary {
  readonly id: string;
  readonly name: string;
  readonly color: string;
  readonly position: number;
  readonly count: number;
}

export interface RunAudience {
  readonly teamId: TeamId;
  readonly taskStationId: string;
  readonly waits: boolean;
  readonly task: Omit<MessagedTask, 'harnessed' | 'atCompleted'>;
  readonly to: MessageAddress;
  readonly run: StoppableRun;
}

export interface TaskRunSummary {
  readonly id: string;
  readonly state: TaskRunState;
  readonly progress: Progress | null;
  readonly attempt: number;
  readonly exitCode: number | null;
  readonly startedAt: Date;
  readonly updatedAt: Date;
  readonly endedAt: Date | null;
  readonly harness: string;
  readonly image: string | null;
  readonly ranOn: RunnerSourceFact | null;
  readonly waiting: RunWaitFact | null;
  readonly station: RunStationSummary | null;
  readonly review: RunReview | null;
  readonly audience: RunAudience;
  readonly driver: RunDriver;
}

export interface TeamRunSummary extends TaskRunSummary {
  readonly taskId: string | null;
  readonly taskTitle: string | null;
  readonly taskDescription: string | null;
}

export interface RunNotesSummary {
  readonly runId: string;
  readonly taskId: string;
  readonly title: string;
  readonly description: string | null;
  readonly attachments: readonly AttachmentSummary[];
  readonly station: RunStationSummary | null;
  readonly createdAt: Date;
  readonly briefing: string;
  readonly progress: Progress | null;
  readonly latestRun: LatestRunSummary;
  readonly notes: readonly InboxNote[];
  readonly folded: readonly InboxFoldedVisit[];
}

interface LatestRunSummary {
  readonly id: string;
  readonly state: TaskRunState;
  readonly progress: Progress | null;
  readonly audience: RunAudience;
}

export interface RanConfig {
  readonly runId: string;
  readonly fingerprint: string;
  readonly parts: StationConfigParts;
}

export interface RunConfigView extends RanConfig {
  readonly taskId: string;
}

export interface RunConfigSummary {
  readonly ran: RanConfig | null;
  readonly before: RunConfigView | null;
  readonly toolsOnMarks: readonly string[];
}

export const RUN_READER = Symbol('RUN_READER');

export interface RunReaderPort {
  listForTask(
    taskId: TaskId,
  ): Promise<RunsInWorkspace<TaskRunSummary[]> | null>;

  // The team's runs, newest first: only those whose task title holds each word of the
  // search, or whose id begins with it, when there is one.
  listForTeam(
    teamId: TeamId,
    page: PageRequest,
    search: SearchWords | null,
  ): Promise<Page<TeamRunSummary>>;

  // Null when the tasks have more runs than that.
  listForTeamTasks(
    teamId: TeamId,
    taskIds: readonly TaskId[],
    atMost: number,
  ): Promise<TeamRunSummary[] | null>;

  findForTeam(teamId: TeamId, runId: RunId): Promise<TeamRunSummary | null>;

  notesFor(runId: RunId): Promise<RunsInWorkspace<RunNotesSummary> | null>;

  taskNotesBetween(
    taskId: TaskId,
    from: number,
    to: number,
  ): Promise<RunsInWorkspace<InboxNote[]> | null>;

  taskMoves(taskId: TaskId): Promise<RunsInWorkspace<TaskMoveSummary[]> | null>;

  configFor(runId: RunId): Promise<RunsInWorkspace<RunConfigSummary> | null>;
}
