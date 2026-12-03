import type { AnswerStage } from '@change-review/domain/aggregates/question-answer.aggregate';
import type { AnswerGrading } from '@change-review/domain/lifecycles/question-answer.lifecycle';
import type { AnswerVerdict } from '@change-review/domain/value-objects/answer-verdict.vo';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';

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
