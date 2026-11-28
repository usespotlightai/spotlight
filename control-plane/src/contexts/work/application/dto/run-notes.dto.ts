import type { UnknownRunUsageFacts } from '@runs/application/ports/run-usage-reader.port';
import type { AttachmentDto } from '@work/application/dto/attachment.dto';
import type { FoldedVisitDto, NoteDto } from '@work/application/dto/inbox.dto';
import type { RunStationDto } from '@work/application/dto/task-run.dto';
import type { MessageOutcome } from '@work/domain/services/message-effect';
import type { Progress } from '@work/domain/value-objects/progress';

interface MeasuredRunSpendDto {
  readonly known: true;
  readonly totalCost: number | null;
  readonly meteredCost: number | null;
  readonly currency: string | null;
  readonly inputTokens: number | null;
  readonly outputTokens: number | null;
  readonly cacheReadTokens: number | null;
  readonly cacheWriteTokens: number | null;
}

export type RunSpendDto = MeasuredRunSpendDto | UnknownRunUsageFacts;

interface LatestRunDto {
  readonly id: string;
  readonly state: string;
  readonly progress: Progress | null;
  readonly waitingForYou: boolean;
  readonly yourMessage: MessageOutcome;
  readonly stoppableByYou: boolean;
}

export interface RunNotesDto {
  readonly runId: string;
  readonly taskId: string;
  readonly title: string;
  readonly description: string | null;
  readonly attachments: readonly AttachmentDto[];
  readonly station: RunStationDto | null;
  readonly createdAt: string;
  readonly briefing: string;
  readonly progress: Progress | null;
  readonly latestRun: LatestRunDto;
  readonly notes: readonly NoteDto[];
  readonly folded: readonly FoldedVisitDto[];
  readonly spend: RunSpendDto | null;
}
