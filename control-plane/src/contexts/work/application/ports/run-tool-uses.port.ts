export const RUN_TOOL_USES = Symbol('RUN_TOOL_USES');

export interface RunTools {
  readonly runId: string;
  /** The tools the run's station config gave it. */
  readonly tools: readonly string[];
  /** The tools among them that the run used; null when some of its tool uses can be purged. */
  readonly used: readonly string[] | null;
}

export interface RunToolUsesPort {
  /** The tools of each task run that work dispatched; a run it did not dispatch is left out. */
  of(runIds: readonly string[]): Promise<readonly RunTools[]>;
}
