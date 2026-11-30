export const RUN_CHECK_FAILURES = Symbol('RUN_CHECK_FAILURES');

export interface RunCheckFailure {
  readonly runId: string;
  readonly repository: string | null;
  readonly command: string;
  readonly output: string;
}

export interface RunCheckFailuresRead {
  readonly runIds: readonly string[];
  readonly perCheck: number;
  readonly outputTail: number;
}

export interface RunCheckFailuresPort {
  ofRuns(
    workspaceId: string,
    read: RunCheckFailuresRead,
  ): Promise<readonly RunCheckFailure[]>;
}
