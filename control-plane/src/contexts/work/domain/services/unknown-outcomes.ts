import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import type { TaskNote } from '@work/domain/entities/task-note.entity';
import type { Voice } from '@work/domain/value-objects/voice.vo';

/**
 * How long a tool call may run. The longest is an opening of a pull request, about 5 minutes at worst:
 * the installation token (about 30 s), the pull-request.opening hook (60 s), what the branch changes
 * (`changedOn`, three GitHub calls of 30 s with 1.25 s of waits, about 91 s) and the opening
 * (`open`, about 91 s the same way). Twice that leaves room for a slow database and the agent's own wait of 2 minutes.
 */
const TOOL_CALL_TIMEOUT_MS = 10 * 60_000;

const MINUTE_MS = 60_000;

/** The calls of a run whose outcome Spotlight did not learn. */
export const UnknownOutcomes = {
  /** A call started a timeout ago has ended, so what it did can be looked up. A younger one may still be running. */
  reconcilable(startedAt: Date, now: Date): boolean {
    return now.getTime() >= startedAt.getTime() + TOOL_CALL_TIMEOUT_MS;
  },

  /** When a call can be looked up, to the next whole minute, so a run told the time is never early. */
  reconcilableAt(startedAt: Date): Date {
    return new Date(
      Math.ceil((startedAt.getTime() + TOOL_CALL_TIMEOUT_MS) / MINUTE_MS) *
        MINUTE_MS,
    );
  },

  /** A person who answers a question of the current run clears the calls that the run made before it asked. An approval or a connection answers only what it asks for. */
  cutoffOf(
    asking: TaskNote | null,
    voice: Voice,
    currentRun: RunId,
  ): Date | null {
    return voice.isPerson &&
      asking !== null &&
      (asking.voice.run?.equals(currentRun) ?? false) &&
      !asking.approval &&
      !asking.connectionAsk
      ? asking.at
      : null;
  },

  /** The calls cleared are the ones started before the question that have also ended, as a call that outlasts the agent's wait may still run when the answer comes. */
  releaseCutoff(askedAt: Date, now: Date): Date {
    return new Date(
      Math.min(askedAt.getTime(), now.getTime() - TOOL_CALL_TIMEOUT_MS),
    );
  },
};
