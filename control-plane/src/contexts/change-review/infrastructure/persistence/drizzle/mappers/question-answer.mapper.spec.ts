import {
  answerStageOf,
  isAnswerTaken,
} from '@change-review/infrastructure/persistence/drizzle/mappers/question-answer.mapper';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { describe, expect, it } from 'vitest';

describe('answerStageOf', () => {
  it('takes back an answer waiting for its grade, graded, missed or left ungraded', () => {
    expect(
      answerStageOf({
        grading: 'pending',
        reply: 'The bot.',
        verdict: null,
        feedback: null,
      }),
    ).toEqual({ kind: 'pending', reply: 'The bot.' });
    expect(
      answerStageOf({
        grading: 'graded',
        reply: 'The bot.',
        verdict: 'right',
        feedback: 'Yes.',
      }),
    ).toEqual({
      kind: 'graded',
      reply: 'The bot.',
      verdict: 'right',
      feedback: 'Yes.',
    });
    expect(
      answerStageOf({
        grading: 'graded',
        reply: null,
        verdict: 'missed',
        feedback: null,
      }),
    ).toEqual({
      kind: 'graded',
      reply: null,
      verdict: 'missed',
      feedback: null,
    });
    expect(
      answerStageOf({
        grading: 'failed',
        reply: 'The bot.',
        verdict: null,
        feedback: null,
      }).kind,
    ).toBe('failed');
  });

  it('refuses a stored grading that does not match its verdict', () => {
    expect(() =>
      answerStageOf({
        grading: 'pending',
        reply: 'The bot.',
        verdict: 'right',
        feedback: null,
      }),
    ).toThrow(
      new InconsistentStateError(
        'question answer',
        'has a verdict that does not match its grading',
      ),
    );
    expect(() =>
      answerStageOf({
        grading: 'graded',
        reply: 'The bot.',
        verdict: null,
        feedback: null,
      }),
    ).toThrow(
      new InconsistentStateError(
        'question answer',
        'has a verdict that does not match its grading',
      ),
    );
  });

  it('refuses an answer with no words that is not missed', () => {
    expect(() =>
      answerStageOf({
        grading: 'pending',
        reply: null,
        verdict: null,
        feedback: null,
      }),
    ).toThrow(
      new InconsistentStateError(
        'question answer',
        'has no words, yet is not missed',
      ),
    );
    expect(() =>
      answerStageOf({
        grading: 'graded',
        reply: null,
        verdict: 'right',
        feedback: null,
      }),
    ).toThrow(
      new InconsistentStateError(
        'question answer',
        'has no words, yet is not missed',
      ),
    );
  });

  it('refuses feedback on an answer that has no grade', () => {
    expect(() =>
      answerStageOf({
        grading: 'failed',
        reply: 'The bot.',
        verdict: null,
        feedback: 'Close.',
      }),
    ).toThrow(InconsistentStateError);
  });
});

describe('isAnswerTaken', () => {
  const refusedBy = (constraint: string, code = '23505') =>
    Object.assign(new Error('refused'), { cause: { code, constraint } });

  it('knows the index of one answer to a question, before and after its migration', () => {
    for (const index of [
      'question_answer_person_question_idx',
      'question_answer_task_question_idx',
      'question_answer_person_idx',
    ]) {
      expect(isAnswerTaken(refusedBy(index))).toBe(true);
    }
  });

  it('is no answer taken when the database refuses something else', () => {
    expect(isAnswerTaken(refusedBy('question_answer_pkey'))).toBe(false);
    expect(
      isAnswerTaken(refusedBy('question_answer_person_idx', '23514')),
    ).toBe(false);
    expect(isAnswerTaken(new Error('connection lost'))).toBe(false);
  });
});
