export interface PendingJobsPort {
  readonly name: string;

  /** Once `stopping` aborts, the process is about to end: a pass over many entries ends after the one it is at, and the next start works the rest. */
  processDue(stopping: AbortSignal): Promise<void>;
  idle?(): Promise<void>;
}
