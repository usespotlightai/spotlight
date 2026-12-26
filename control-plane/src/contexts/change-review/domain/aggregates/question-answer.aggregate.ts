import type { ChangeStack } from '@change-review/domain/aggregates/change-stack.aggregate';
import { InvalidAnswerError } from '@change-review/domain/exceptions/invalid-answer.error';
import { QuestionAlreadyAnsweredError } from '@change-review/domain/exceptions/question-already-answered.error';
import {
  type AnswerGrading,
  QUESTION_ANSWER_LIFECYCLE,
} from '@change-review/domain/lifecycles/question-answer.lifecycle';
import {
  answersQuestion,
  sharesAnswers,
} from '@change-review/domain/services/shown-answer';
import { assertOneOwner } from '@change-review/domain/services/stack-owner';
import { textOrNull } from '@change-review/domain/services/text-or-null';
import type { AnswerVerdict } from '@change-review/domain/value-objects/answer-verdict.vo';
import type { ChangeStackId } from '@change-review/domain/value-objects/change-stack-id.vo';
import { GradingRound } from '@change-review/domain/value-objects/grading-round.vo';
import type { QuestionAnswerId } from '@change-review/domain/value-objects/question-answer-id.vo';
import type { RepositoryName } from '@change-review/domain/value-objects/repository-name.vo';
import type { SessionFailure } from '@change-review/domain/value-objects/session-failure.vo';
import type { LayerQuestion } from '@change-review/domain/value-objects/stack-cohort.vo';
import type { QuestionId } from '@change-review/domain/value-objects/stack-ids';
import { startOf } from '@shared-kernel/domain/cut';
import { EventRecorder } from '@shared-kernel/domain/event-recorder';
import type { HasPendingJob } from '@shared-kernel/domain/has-pending-job';
import type { StateOf } from '@shared-kernel/domain/lifecycle';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import {
  type ModelCall,
  ModelUsage,
} from '@shared-kernel/domain/value-objects/model-usage.vo';
import { PendingJob } from '@shared-kernel/domain/value-objects/pending-job.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import type { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export interface AnswerGrade {
  readonly verdict: AnswerVerdict;
  readonly feedback: string;
}

export interface GradedReply {
  readonly grade: AnswerGrade;
  readonly usage: ModelCall | null;
}

const MAX_REPLY = 4_000;

const MAX_FEEDBACK = 2_000;

const replyOf = (raw: string | null): string | null => {
  const reply = textOrNull(raw?.trim());

  if (reply !== null && reply.length > MAX_REPLY) {
    throw new InvalidAnswerError(`must be at most ${MAX_REPLY} characters`);
  }

  return reply;
};

const feedbackOf = (raw: string): string | null =>
  startOf(raw.trim(), MAX_FEEDBACK).trimEnd() || null;

export type AnswerStage = StateOf<
  AnswerGrading,
  {
    pending: { reply: string };
    graded: {
      reply: string | null;
      verdict: AnswerVerdict;
      feedback: string | null;
    };
    failed: { reply: string };
  }
>;

/** An answer in words waits for its grade; "I don't know" is missed at once. */
const answeredWith = (
  raw: string | null,
  from: AnswerGrading | null,
): AnswerStage => {
  const reply = replyOf(raw);
  const { answer, miss } = QUESTION_ANSWER_LIFECYCLE.transitions;

  return nonEmpty(reply)
    ? {
        kind:
          from === null
            ? answer.to
            : QUESTION_ANSWER_LIFECYCLE.next('answer', from),
        reply,
      }
    : {
        kind:
          from === null
            ? miss.to
            : QUESTION_ANSWER_LIFECYCLE.next('miss', from),
        reply: null,
        verdict: 'missed',
        feedback: null,
      };
};

export class QuestionAnswer
  extends EventRecorder
  implements HasPendingJob<QuestionAnswer>
{
  private constructor(
    readonly id: QuestionAnswerId,
    readonly workspaceId: WorkspaceId,
    readonly taskId: TaskId | null,
    readonly teamId: TeamId | null,
    readonly stackId: ChangeStackId,
    readonly repository: RepositoryName | null,
    readonly questionId: QuestionId,
    readonly personId: UserId,
    readonly asked: string,
    readonly expected: string,
    readonly stage: AnswerStage,
    readonly usage: ModelUsage,
    readonly job: PendingJob,
    readonly answeredAt: Date,
    readonly version: number,
  ) {
    super();
  }

  static given(input: {
    id: QuestionAnswerId;
    stack: Pick<
      ChangeStack,
      'id' | 'workspaceId' | 'taskId' | 'teamId' | 'repository'
    >;
    question: LayerQuestion;
    personId: UserId;
    reply: string | null;
    now: Date;
  }): QuestionAnswer {
    const stage = answeredWith(input.reply, null);
    const { stack } = input;

    assertOneOwner('question answer', stack);

    return new QuestionAnswer(
      input.id,
      stack.workspaceId,
      stack.taskId,
      stack.teamId,
      stack.id,
      stack.repository,
      input.question.id,
      input.personId,
      input.question.question,
      input.question.answer,
      stage,
      ModelUsage.none(),
      PendingJob.fresh(),
      input.now,
      0,
    );
  }

  static rehydrate(input: {
    id: QuestionAnswerId;
    workspaceId: WorkspaceId;
    taskId: TaskId | null;
    teamId: TeamId | null;
    stackId: ChangeStackId;
    repository: RepositoryName | null;
    questionId: QuestionId;
    personId: UserId;
    asked: string;
    expected: string;
    stage: AnswerStage;
    usage: ModelUsage;
    job: PendingJob;
    answeredAt: Date;
    version: number;
  }): QuestionAnswer {
    assertOneOwner('question answer', input);

    return new QuestionAnswer(
      input.id,
      input.workspaceId,
      input.taskId,
      input.teamId,
      input.stackId,
      input.repository,
      input.questionId,
      input.personId,
      input.asked,
      input.expected,
      input.stage,
      input.usage,
      input.job,
      input.answeredAt,
      input.version,
    );
  }

  get grading(): AnswerGrading {
    return this.stage.kind;
  }

  get reply(): string | null {
    return this.stage.reply;
  }

  get verdict(): AnswerVerdict | null {
    return this.stage.kind === 'graded' ? this.stage.verdict : null;
  }

  get feedback(): string | null {
    return this.stage.kind === 'graded' ? this.stage.feedback : null;
  }

  static refuseIfAnsweredIn(
    answers: readonly QuestionAnswer[],
    question: LayerQuestion,
    stack: Pick<ChangeStack, 'id' | 'taskId' | 'repository'>,
  ): void {
    const scope = {
      stackId: stack.id,
      taskId: stack.taskId,
      repository: stack.repository,
    };

    for (const answer of answers) {
      if (sharesAnswers(answer, scope)) {
        answer.refuseIfAnswered(question);
      }
    }
  }

  answers(question: LayerQuestion): boolean {
    return answersQuestion(this, question);
  }

  refuseIfAnswered(question: LayerQuestion): void {
    if (this.answers(question)) {
      throw new QuestionAlreadyAnsweredError();
    }
  }

  answeredAgain(input: {
    question: LayerQuestion;
    reply: string | null;
    now: Date;
  }): QuestionAnswer {
    if (input.question.id !== this.questionId) {
      throw new InvalidAnswerError('can only answer its own question again');
    }
    this.refuseIfAnswered(input.question);

    return this.with({
      asked: input.question.question,
      expected: input.question.answer,
      stage: answeredWith(input.reply, this.grading),
      job: PendingJob.fresh(),
      answeredAt: input.now,
    });
  }

  /** The session that grades this reply now: a retried job grades in a new round, a job that waits keeps its round. */
  get gradingRound(): GradingRound {
    return GradingRound.of({
      answerId: this.id,
      answeredAt: this.answeredAt,
      attempt: this.job.attempts,
    });
  }

  get hasPendingJob(): boolean {
    return this.grading === 'pending';
  }

  get jobExhausted(): boolean {
    return this.job.exhausted;
  }

  leaseJob(now: Date): QuestionAnswer {
    if (!this.hasPendingJob) {
      throw new InvalidAnswerError('has no grade to wait for');
    }
    if (!this.job.isDue(now) || this.job.exhausted) {
      throw new InvalidAnswerError('cannot be graded again yet');
    }

    return this.with({ job: this.job.lease(now) });
  }

  scheduleRetry(now: Date): QuestionAnswer {
    if (!this.hasPendingJob) {
      return this;
    }

    return this.job.exhausted
      ? this.deadLetter()
      : this.with({ job: this.job.scheduleRetry(now) });
  }

  waitJob(now: Date): QuestionAnswer {
    return this.hasPendingJob ? this.with({ job: this.job.wait(now) }) : this;
  }

  deadLetter(): QuestionAnswer {
    return this.ungraded();
  }

  /**
   * Looks again now at the session grading the reply, because that session settled. A round of another answer or of an
   * earlier reply wakes nothing; a job that does not wait stays as it is.
   */
  wake(round: GradingRound, now: Date): QuestionAnswer {
    if (!this.hasPendingJob || !round.gradesReplyOf(this.id, this.answeredAt)) {
      return this;
    }

    const job = this.job.wake(now);

    return job === this.job ? this : this.with({ job });
  }

  /**
   * Settles a grade that its session failed to give. A failure the same session would meet again leaves the answer
   * ungraded; any other failure grades it again later, until the attempts run out.
   */
  gradingFailed(failure: SessionFailure, now: Date): QuestionAnswer {
    return failure.lasting ? this.ungraded() : this.scheduleRetry(now);
  }

  graded(graded: GradedReply): QuestionAnswer {
    return this.with({
      stage: {
        kind: QUESTION_ANSWER_LIFECYCLE.next(
          'grade',
          this.grading,
          () => new InvalidAnswerError('has no grade to wait for'),
        ),
        reply: this.reply,
        verdict: graded.grade.verdict,
        feedback: feedbackOf(graded.grade.feedback),
      },
      usage: this.usage.with(graded.usage),
      job: PendingJob.fresh(),
    });
  }

  /** Gives up on the grade; the reviewer keeps the expected answer to compare with. */
  ungraded(): QuestionAnswer {
    const { stage } = this;

    return stage.kind === 'pending'
      ? this.with({
          stage: {
            kind: QUESTION_ANSWER_LIFECYCLE.next('fail', stage.kind),
            reply: stage.reply,
          },
          job: PendingJob.fresh(),
        })
      : this;
  }

  private with(change: {
    asked?: string;
    expected?: string;
    stage?: AnswerStage;
    usage?: ModelUsage;
    job?: PendingJob;
    answeredAt?: Date;
  }): QuestionAnswer {
    const next = new QuestionAnswer(
      this.id,
      this.workspaceId,
      this.taskId,
      this.teamId,
      this.stackId,
      this.repository,
      this.questionId,
      this.personId,
      change.asked ?? this.asked,
      change.expected ?? this.expected,
      change.stage ?? this.stage,
      change.usage ?? this.usage,
      change.job ?? this.job,
      change.answeredAt ?? this.answeredAt,
      this.version,
    );

    next.inheritEvents(this);

    return next;
  }
}
