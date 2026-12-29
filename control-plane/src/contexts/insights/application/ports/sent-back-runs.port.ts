import type { SentBackRun } from '@insights/domain/services/send-back-correction';
import type { TaskAction } from '@insights/domain/value-objects/task-action.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';

export const SENT_BACK_RUNS = Symbol('INSIGHTS_SENT_BACK_RUNS');

export interface SentBackRunsPort {
  // The run that a message sent back, as Work says; null for a send-back that was no message, or that sent back no run.
  byMessage(taskId: TaskId, sentBack: TaskAction): Promise<SentBackRun | null>;
}
