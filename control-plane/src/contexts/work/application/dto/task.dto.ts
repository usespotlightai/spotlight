import type { AttachmentDto } from '@work/application/dto/attachment.dto';
import type { DriftedPart } from '@work/domain/services/config-drift';
import {
  HAND_MOVE_DENIALS,
  type HandMoveDenial,
} from '@work/domain/services/hand-moves';
import type { MessageOutcome } from '@work/domain/services/message-effect';
import { HOLD_ENDS } from '@work/domain/value-objects/hold-end';
import { HOLD_VERDICTS } from '@work/domain/value-objects/hold-verdict';
import { PROGRESSES, type Progress } from '@work/domain/value-objects/progress';
import {
  TASK_ORIGIN_KINDS,
  type TaskOriginKind,
} from '@work/domain/value-objects/task-origin.vo';

export const PROGRESS_NAMES = PROGRESSES;

export const HOLD_VERDICT_NAMES = HOLD_VERDICTS;

export const HOLD_END_NAMES = HOLD_ENDS;

export const HAND_MOVE_DENIAL_NAMES = HAND_MOVE_DENIALS;

interface TaskNoteDto {
  readonly position: number;
  readonly station: string | null;
  readonly body: string;
}

interface TaskPersonDto {
  readonly id: string;
  readonly name: string;
  readonly image: string | null;
}

interface TaskHoldDto {
  readonly by: TaskPersonDto;
  readonly startedAt: string;
  readonly runId: string | null;
  readonly heldMoveTo: string | null;
  readonly chatId: string | null;
  readonly viewerDrives: boolean;
  readonly viewerEnds: boolean;
}

interface TaskReviewDto {
  readonly conversationId: string;
}

export interface TaskDto {
  readonly id: string;
  readonly stationId: string;
  readonly revision: number;
  readonly title: string;
  readonly description: string | null;
  readonly attachments: readonly AttachmentDto[];
  readonly createdAt: string;
  readonly progress: Progress | null;
  readonly awaitingReview: TaskReviewDto | null;
  readonly waitingForYou: boolean;
  readonly yourMessage: MessageOutcome;
  readonly finished: boolean;
  readonly pullRequests: readonly string[];
  readonly note: TaskNoteDto | null;
  readonly createdBy: TaskPersonDto | null;
  readonly assignee: TaskPersonDto | null;
  readonly source: string | null;
  readonly origin: TaskOriginName;
  readonly hold: TaskHoldDto | null;
  readonly runNotStarted: TaskRunNotStartedDto | null;
  readonly handMoves: readonly TaskHandMoveDto[];
  readonly blockedBy: readonly LinkedTaskDto[];
  readonly blocks: readonly LinkedTaskDto[];
  readonly related: readonly LinkedTaskDto[];
  readonly blockable: boolean;
  readonly startsOver: boolean;
  readonly configurationChanged: readonly DriftedPart[];
}

interface LinkedStationDto {
  readonly color: string;
  readonly position: number;
  readonly count: number;
}

export interface LinkedTaskDto {
  readonly id: string;
  readonly title: string | null;
  readonly teamId: string;
  readonly station: LinkedStationDto | null;
}

interface TaskHandMoveDto {
  readonly stationId: string;
  readonly denial: HandMoveDenial | null;
  readonly skips: readonly string[];
  readonly sendsBack: boolean;
  readonly reroutes: boolean;
}

interface TaskRunNotStartedDto {
  readonly harness: string;
}

export const TASK_ORIGIN_NAMES = TASK_ORIGIN_KINDS;

export type TaskOriginName = TaskOriginKind;
