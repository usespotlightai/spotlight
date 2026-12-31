import type {
  Effect,
  EffectsPort,
} from '@shared-kernel/application/ports/effects.port';
import type { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { Tool } from '@shared-kernel/domain/value-objects/tool.vo';
import type { RunMarksPort } from '@work/application/ports/run-marks.port';
import { questionIn, viewIn } from '@work/application/services/question-key';
import {
  type MarkedAct,
  RunEffectScopes,
} from '@work/application/services/run-effect-scopes';
import type { Chat } from '@work/domain/aggregates/chat.aggregate';
import type { Task } from '@work/domain/aggregates/task.aggregate';
import type { ChatRepository } from '@work/domain/repositories/chat.repository';
import type { DispatchRepository } from '@work/domain/repositories/dispatch.repository';
import { ConversationAudience } from '@work/domain/services/conversation-audience';
import { TaskQuestion } from '@work/domain/value-objects/task-question.vo';

// Its calls alone don't tell what it did: one that did more than answer is marked.
const ANSWERING = Tool.of('answer-task');

/** What the run of a chat left behind, besides its answer to a task. */
export class RunTraces {
  constructor(
    private readonly effects: EffectsPort,
    private readonly dispatches: DispatchRepository,
    private readonly chats: ChatRepository,
    private readonly marks: RunMarksPort,
  ) {}

  /** Before the act, so that one whose end nobody hears of counts too. In a transaction, together with the act. */
  async mark(runId: RunId, act: MarkedAct): Promise<void> {
    const marked: Effect = {
      scope: RunEffectScopes.ofAct(runId, act),
      key: 'marked',
      request: null,
    };

    await this.marks.keep(marked);
  }

  /**
   * What it says on a task lasts, and so does taking one over. Only its answer to a question that woke it, and its view on
   * a request that did, is what it is there for.
   */
  async markReply(
    runId: RunId,
    task: Task,
    how: 'answer' | 'pass-on' | 'take-over',
  ): Promise<void> {
    const ask = task.pendingAsk;
    const givesItsView =
      how === 'pass-on' &&
      ask !== null &&
      !ConversationAudience.asksAQuestion(ask);
    const isWhatItIsFor =
      ask !== null &&
      (how === 'answer' || givesItsView) &&
      (await this.wasWoken(
        runId,
        givesItsView ? viewIn : questionIn,
        TaskQuestion.of(task.id, ask.position),
      ));

    if (!isWhatItIsFor) {
      await this.mark(runId, 'reply');
    }
  }

  /**
   * Whether anything of it lasts: a tool call that may have changed something, a push, an artifact, an approval that it
   * asked for, words on a task that are no answer to its own question, or a message of a person that it took up. In
   * doubt it did. What a shell command sent by itself stays unseen.
   */
  async leftAnything(runId: RunId): Promise<boolean> {
    const chat = await this.chatOf(runId);

    if (!chat || chat.wasTouchedBy(runId)) {
      return true;
    }

    const answering = RunEffectScopes.ofTool(runId, ANSWERING);
    const scopes = await this.effects.scopesUnder(RunEffectScopes.ofRun(runId));

    return scopes.some((scope) => scope !== answering);
  }

  private async wasWoken(
    runId: RunId,
    askedIn: (key?: string) => TaskQuestion | null,
    question: TaskQuestion,
  ): Promise<boolean> {
    const wakeUp = (await this.chatOf(runId))?.wakeUpOf(runId);

    return (
      wakeUp?.causes.some(({ key }) => askedIn(key)?.equals(question)) ?? false
    );
  }

  private async chatOf(runId: RunId): Promise<Chat | null> {
    const subject = (await this.dispatches.find(runId))?.subject;

    return subject?.kind === 'chat' ? this.chats.find(subject.chatId) : null;
  }
}
