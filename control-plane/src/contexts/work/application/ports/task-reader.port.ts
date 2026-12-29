import type { Page } from '@shared-kernel/application/dto/page.dto';
import type { SearchWords } from '@shared-kernel/domain/value-objects/search-words.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { PageRequest } from '@work/application/dto/page.dto';
import type { AttachmentSummary } from '@work/application/ports/attachment-reader.port';
import type { RanOn } from '@work/domain/services/config-drift';
import type { OpenAsk } from '@work/domain/services/conversation-audience';
import type { Progress } from '@work/domain/value-objects/progress';
import type { TaskOriginKind } from '@work/domain/value-objects/task-origin.vo';

export interface TaskNoteSummary {
  readonly position: number;
  readonly station: string | null;
  readonly body: string;
}

interface TaskReviewSummary {
  readonly conversationId: string;
  readonly ask: OpenAsk | null;
}

interface TaskPersonSummary {
  readonly id: string;
  readonly name: string;
  readonly image: string | null;
}

export interface TaskHoldSummary {
  readonly by: TaskPersonSummary;
  readonly startedAt: Date;
  readonly runId: string | null;
  readonly heldMoveTo: string | null;
  readonly chatId: string | null;
}

interface LinkedStationSummary {
  readonly color: string;
  readonly position: number;
  readonly count: number;
}

export interface LinkedTaskSummary {
  readonly id: string;
  readonly title: string;
  readonly teamId: string;
  readonly station: LinkedStationSummary;
}

export interface TaskSummary {
  readonly id: string;
  readonly stationId: string;
  readonly revision: number;
  readonly title: string;
  readonly description: string | null;
  readonly attachments: readonly AttachmentSummary[];
  readonly createdAt: Date;
  readonly progress: Progress | null;
  readonly awaitingReview: TaskReviewSummary | null;
  readonly finished: boolean;
  readonly running: boolean;
  readonly pullRequests: readonly string[];
  readonly note: TaskNoteSummary | null;
  readonly createdBy: TaskPersonSummary | null;
  readonly assignee: TaskPersonSummary | null;
  readonly source: string | null;
  readonly origin: TaskOriginKind;
  // The station the task was filed or created at.
  readonly originStationId: string | null;
  readonly hold: TaskHoldSummary | null;
  readonly runNotStarted: TaskRunNotStartedSummary | null;
  readonly keepsSession: boolean;
  readonly ranOn: RanOn | null;
  readonly blocked: boolean;
  readonly blockedBy: readonly LinkedTaskSummary[];
  readonly blocks: readonly LinkedTaskSummary[];
  readonly related: readonly LinkedTaskSummary[];
}

interface TaskRunNotStartedSummary {
  readonly harness: string;
}

export type TaskListing =
  | { readonly state: 'board'; readonly search: SearchWords | null }
  | {
      readonly state: 'completed-station';
      readonly lineId: string | null;
      readonly search: SearchWords | null;
      readonly page: PageRequest;
    };

export const TASK_READER = Symbol('TASK_READER');

export interface BoardTaskSummary extends TaskSummary {
  readonly rank: string;
}

export interface TaskReaderPort {
  listForTeam(teamId: TeamId, listing: TaskListing): Promise<Page<TaskSummary>>;

  findInTeam(teamId: TeamId, taskId: TaskId): Promise<TaskSummary | null>;

  // Every task on the board, or only those of the given tasks that are on it.
  onBoard(
    teamId: TeamId,
    only: readonly TaskId[] | null,
  ): Promise<readonly BoardTaskSummary[]>;
}
