import type { AgentsPort } from '@agents/application/ports/agents.port';
import type { WakeUpsPort } from '@agents/application/ports/wake-ups.port';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import type { TaskDispatching } from '@work/application/services/dispatch-task.service';
import { handedToRun } from '@work/application/services/handed-to-run';
import type { Task } from '@work/domain/aggregates/task.aggregate';
import type { TaskAskedAgent } from '@work/domain/events/task-asked-agent.event';
import type { TaskEndingReported } from '@work/domain/events/task-ending-reported.event';
import { UnknownTaskError } from '@work/domain/exceptions/unknown-task.error';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import type { TaskRepository } from '@work/domain/repositories/task.repository';
import { NotePosition } from '@work/domain/value-objects/note-position.vo';
import { SpeakingAgent } from '@work/domain/value-objects/speaking-agent.vo';
import { TaskNoteBody } from '@work/domain/value-objects/task-note-body.vo';
import { Voice } from '@work/domain/value-objects/voice.vo';

export const LEAVE_QUESTIONS_EVERY_MS = 60_000;

const SWEEPS_AT_MOST = 100;

const ASKED = 'task-asked';

type Causes = readonly { readonly key?: string; readonly kind: string }[];

const keyOf = (task: TaskId, ask: NotePosition): string =>
  `${ASKED}:${task.value}:${ask.value}`;

const questionIn = (
  key: string | undefined,
): { readonly task: TaskId; readonly ask: NotePosition } | null => {
  const [kind, task, ask] = (key ?? '').split(':');

  return kind === ASKED && task && ask
    ? { task: TaskId.of(task), ask: NotePosition.of(Number(ask)) }
    : null;
};

// Takes the questions of a task to the agent that follows it, and leaves them to people when it does not answer.
export class TaskQuestions {
  constructor(
    private readonly tasks: TaskRepository,
    private readonly chats: ChatRepository,
    private readonly lines: LineMapsPort,
    private readonly agents: AgentsPort,
    private readonly wakeUps: WakeUpsPort,
    private readonly dispatch: TaskDispatching,
    private readonly transaction: TransactionPort,
    private readonly clock: ClockPort,
  ) {}

  async onAsked(event: TaskAskedAgent): Promise<void> {
    const task = await this.tasks.find(event.taskId);
    const ask = task?.openAsk;

    if (!task?.firstResponder || !ask?.position.equals(event.ask)) {
      return;
    }

    const answer = await this.wakeUps.request({
      agentId: event.agent,
      place: await this.placeOf(task, event.agent),
      cause: {
        kind: 'task-asked',
        key: keyOf(task.id, event.ask),
        subject: task.title.value,
        instruction: [
          `Task ${task.id.value} waits for an answer${ask.station ? ` at ${ask.station.value}` : ''}. It says:`,
          ask.body.value,
          `Read the task before you answer. If you know the answer, give it with answer-task. If a person must decide, as on scope, priorities or anything hard to undo, pass it on with what you recommend.`,
        ].join('\n\n'),
      },
    });

    if (answer === 'refused') {
      await this.leave(task.id, event.ask);
    }
  }

  // It carries on with what it started.
  async onEnded(event: TaskEndingReported): Promise<void> {
    if (event.ending.state !== 'completed') {
      return;
    }

    const task = await this.tasks.find(event.taskId);

    if (task?.follower) {
      await this.wakeUps.request({
        agentId: task.follower.id,
        place: await this.placeOf(task, task.follower.id),
        cause: {
          kind: 'task-ended',
          key: `task-ended:${task.id.value}:${+event.at}`,
          subject: task.title.value,
          instruction: null,
        },
      });
    }
  }

  // The wake-up is over. A question that its agent answered or passed on has nobody to answer first any more.
  async wakeUpOver(causes: Causes): Promise<void> {
    for (const cause of causes) {
      const question = questionIn(cause.key);

      if (question) {
        await this.leave(question.task, question.ask);
      }
    }
  }

  async leaveOverdue(): Promise<void> {
    for (const place of await this.tasks.withAgentAnswerDueBefore(
      this.clock.now(),
      SWEEPS_AT_MOST,
    )) {
      await this.leave(place.id, null);
    }
  }

  async answer(
    agentId: AgentId,
    taskId: TaskId,
    words: string,
    passesOn: boolean,
  ): Promise<void> {
    const agent = await this.agents.find(agentId);

    if (!agent) {
      throw new InconsistentStateError('agent', 'answers a task yet is gone');
    }

    await this.transaction.inTransaction(async () => {
      const task = await this.tasks.find(taskId);
      const line = task ? await this.lines.findByStation(task.stationId) : null;

      if (!task || !line?.teamId.equals(agent.teamId)) {
        throw new UnknownTaskError(taskId.value);
      }

      const note = {
        line,
        body: TaskNoteBody.fromInput(words, []),
        at: this.clock.now(),
        voice: Voice.agent(
          SpeakingAgent.of({ id: agent.id.value, name: agent.name }),
        ),
      };

      await this.tasks.save(
        passesOn
          ? task.passedToPeople(note)
          : await handedToRun(this.dispatch, task.answeredByAgent(note), line),
      );
    });
  }

  private async leave(id: TaskId, ask: NotePosition | null): Promise<void> {
    await this.transaction.inTransaction(async () => {
      const task = await this.tasks.find(id);
      const left = task?.leftToPeople(ask, this.clock.now());

      if (left && left !== task) {
        await this.tasks.save(left);
      }
    });
  }

  // Where the task came from. What was planned in a private chat stays there.
  private async placeOf(task: Task, agent: AgentId) {
    const origin =
      task.proposedIn?.kind === 'chat'
        ? await this.chats.find(task.proposedIn.chatId)
        : null;

    return origin &&
      origin.startedBy &&
      !origin.scope.isShared &&
      origin.scope.agent?.equals(agent)
      ? {
          kind: 'private' as const,
          chatId: origin.id.value,
          personId: origin.startedBy.value,
        }
      : { kind: 'main' as const };
  }
}
