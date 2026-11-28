import type { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import type { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';

export const FILED_TASKS = Symbol('FILED_TASKS');

export interface FiledTask {
  readonly lineId: LineId;
  readonly stationId: StationId;
  readonly title: string;
  readonly description: string;
  readonly filedBy: UserId | null;
}

export interface FiledTasksPort {
  file(task: FiledTask): Promise<TaskId>;

  note(taskId: TaskId, text: string): Promise<boolean>;
}
