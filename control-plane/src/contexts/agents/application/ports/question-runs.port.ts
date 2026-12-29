import { QuestionTime } from '@agents/domain/services/question-time';
import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

export const QUESTION_RUNS = Symbol('QUESTION_RUNS');

/** After so many minutes of work on a question, Spotlight can stop the run. */
export const QUESTION_RUN_MINUTES = QuestionTime.WORKS_AT_MOST_MINUTES;

/** What Work knows of a run that is to answer questions of tasks. */
export interface QuestionRunsPort {
  // One of the questions still waits for this agent, and the run left nothing behind. In doubt it is not stuck. Each
  // question is named by the key of its cause.
  isStuck(
    agent: AgentId,
    runId: RunId,
    questions: readonly string[],
  ): Promise<boolean>;
}
