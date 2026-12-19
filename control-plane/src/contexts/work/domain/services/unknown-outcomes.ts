import type { TaskNote } from '@work/domain/entities/task-note.entity';
import type { Voice } from '@work/domain/value-objects/voice.vo';

/** How long a tool call may run: longer than the agent waits for its answer (2 minutes), and than a GitHub call with its retries. */
const TOOL_CALL_TIMEOUT_MS = 5 * 60_000;

/** The calls of a run whose outcome Spotlight did not learn. */
export const UnknownOutcomes = {
  /** A call started before the timeout has ended, so what it did can be looked up. A younger one may still be running. */
  reconcilable(startedAt: Date, now: Date): boolean {
    return now.getTime() - startedAt.getTime() > TOOL_CALL_TIMEOUT_MS;
  },

  /** A person who answers the question of the run clears the calls that the run made before it asked. An approval or a connection answers only what it asks for. */
  cutoffOf(asking: TaskNote | null, voice: Voice): Date | null {
    return voice.isPerson &&
      asking !== null &&
      !asking.approval &&
      !asking.connectionAsk
      ? asking.at
      : null;
  },
};
