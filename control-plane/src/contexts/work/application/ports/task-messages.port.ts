export const TASK_MESSAGES = Symbol('TASK_MESSAGES');

export interface TaskMessageSpan {
  readonly taskId: string;
  readonly after: Date;
  readonly before: Date;
}

export interface TaskMessagesPort {
  personMessagesIn(
    spans: readonly TaskMessageSpan[],
  ): Promise<readonly number[]>;
}
