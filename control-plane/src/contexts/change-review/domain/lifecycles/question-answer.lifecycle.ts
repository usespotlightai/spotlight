import { InvalidAnswerError } from '@change-review/domain/exceptions/invalid-answer.error';
import { lifecycle } from '@shared-kernel/domain/lifecycle';

export const ANSWER_GRADINGS = ['pending', 'graded', 'failed'] as const;

/** Where grading an answer stands: an answer in words waits for its grade, and an answer of "I don't know" needs none. */
export type AnswerGrading = (typeof ANSWER_GRADINGS)[number];

export const QUESTION_ANSWER_LIFECYCLE = lifecycle(
  {
    name: 'question answer',
    states: ANSWER_GRADINGS,
    initial: ['pending', 'graded'],
    transitions: {
      answer: { from: ['pending', 'graded', 'failed'], to: 'pending' },
      miss: { from: ['pending', 'graded', 'failed'], to: 'graded' },
      grade: { from: ['pending'], to: 'graded' },
      fail: { from: ['pending'], to: 'failed' },
    },
  },
  ({ event, from }) => new InvalidAnswerError(`cannot ${event} while ${from}`),
);
