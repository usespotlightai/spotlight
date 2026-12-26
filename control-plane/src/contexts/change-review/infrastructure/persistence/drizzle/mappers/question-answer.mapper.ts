import type { AnswerStage } from '@change-review/domain/aggregates/question-answer.aggregate';
import type { AnswerGrading } from '@change-review/domain/lifecycles/question-answer.lifecycle';
import type { AnswerVerdict } from '@change-review/domain/value-objects/answer-verdict.vo';
import {
  UNIQUE_VIOLATION,
  violates,
} from '@platform/persistence/drizzle/violations';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';

const ONE_ANSWER_INDEXES = [
  'question_answer_person_question_idx',
  'question_answer_task_question_idx',
  // The index before 20261226133135, which allows one answer in a place whatever it asks. The code can run before that
  // migration does; to be removed one release later.
  'question_answer_person_idx',
] as const;

/** Whether the database refused an answer because the person has one to that question. */
export const isAnswerTaken = (error: unknown): boolean =>
  ONE_ANSWER_INDEXES.some((index) => violates(error, UNIQUE_VIOLATION, index));

const inconsistent = (problem: string): InconsistentStateError =>
  new InconsistentStateError('question answer', problem);

const noWords = (): InconsistentStateError =>
  inconsistent('has no words, yet is not missed');

const wrongVerdict = (): InconsistentStateError =>
  inconsistent('has a verdict that does not match its grading');

export const answerStageOf = (stored: {
  readonly grading: AnswerGrading;
  readonly reply: string | null;
  readonly verdict: AnswerVerdict | null;
  readonly feedback: string | null;
}): AnswerStage => {
  const { grading, reply, verdict, feedback } = stored;

  if (grading === 'graded') {
    if (reply === null && verdict !== 'missed') {
      throw noWords();
    }
    if (verdict === null) {
      throw wrongVerdict();
    }

    return { kind: grading, reply, verdict, feedback };
  }

  if (reply === null) {
    throw verdict === 'missed' ? wrongVerdict() : noWords();
  }
  if (verdict !== null) {
    throw wrongVerdict();
  }
  if (feedback !== null) {
    throw inconsistent(`has feedback while ${grading}`);
  }

  return { kind: grading, reply };
};
