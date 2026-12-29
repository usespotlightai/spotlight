import type { TaskDto } from '@work/application/dto/task.dto';

interface BoardTaskDto {
  readonly rank: string;
  readonly task: TaskDto;
}

export interface BoardChangesDto {
  readonly whole: boolean;
  readonly tasks: readonly BoardTaskDto[];
  readonly removed: readonly string[];
  readonly position: string;
}
