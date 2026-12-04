export const TASK_SERVER_STATES = ['running', 'stopped'] as const;

export type TaskServerState = (typeof TASK_SERVER_STATES)[number];

export interface TaskServerDto {
  readonly port: number;
  readonly address: string;
  readonly process: string;
  readonly command: readonly string[];
  readonly cwd: string;
  readonly title: string | null;
  readonly label: string | null;
  readonly state: TaskServerState;
}
