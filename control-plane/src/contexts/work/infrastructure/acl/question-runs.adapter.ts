import type { QuestionRunsPort } from '@agents/application/ports/question-runs.port';
import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { questionIn, viewIn } from '@work/application/services/question-key';
import type { RunTraces } from '@work/application/services/run-traces.service';
import type { TaskRepository } from '@work/domain/repositories/task.repository';

export class QuestionRuns implements QuestionRunsPort {
  constructor(
    private readonly tasks: TaskRepository,
    private readonly traces: Pick<RunTraces, 'leftAnything'>,
  ) {}

  // What it left is read last, so that as little as possible can happen between the look and the stop.
  async isStuck(
    agent: AgentId,
    runId: RunId,
    questions: readonly string[],
  ): Promise<boolean> {
    return (
      (questions.some((key) => viewIn(key) !== null) ||
        (await this.oneIsOpen(agent, questions))) &&
      !(await this.traces.leftAnything(runId))
    );
  }

  private async oneIsOpen(
    agent: AgentId,
    questions: readonly string[],
  ): Promise<boolean> {
    for (const key of questions) {
      const question = questionIn(key);
      const task = question ? await this.tasks.find(question.task) : null;

      if (question && task?.waitsForAgent(agent, question.ask)) {
        return true;
      }
    }

    return false;
  }
}
