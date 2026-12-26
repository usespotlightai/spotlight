import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';

import { LayerQuestions } from '@/components/features/changes/LayerQuestions';
import { LayerQuestionThread } from '@/components/features/changes/LayerQuestionThread';
import type { LayerQuestion } from '@/lib/change-stack';
import { StackTeamContext, StackVisitorContext } from '@/lib/review-context';
import { INVITATIONS } from '@/test/fixtures/change-stack';

const mutate = vi.fn();

vi.mock('@/hooks/api/useAnswerStackQuestion', () => ({
  useAnswerStackQuestion: () => ({
    isPending: false,
    isError: false,
    mutate,
  }),
}));
vi.mock('@/hooks/useMe', () => ({
  useMe: () => ({ id: 'user_1', name: 'Maya Chen', image: null }),
}));

const QUESTION: LayerQuestion = {
  id: 'c1.l2.q1',
  question: 'What happens when someone accepts an expired invitation?',
  hunks: ['h1', 'h2'],
  answered: null,
};

const shown = (question: LayerQuestion, onReveal = vi.fn()) =>
  render(
    <StackTeamContext value="team_1">
      <LayerQuestionThread
        stack={INVITATIONS}
        question={question}
        onReveal={onReveal}
      />
    </StackTeamContext>,
  );

describe('LayerQuestionThread', () => {
  it('sends the answer in the reviewer’s words', async () => {
    shown(QUESTION);

    await userEvent.type(
      screen.getByRole('textbox', { name: `Answer “${QUESTION.question}”` }),
      'It is refused.',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Check' }));

    expect(mutate).toHaveBeenLastCalledWith({
      teamId: 'team_1',
      stackId: INVITATIONS.id,
      questionId: 'c1.l2.q1',
      asked: QUESTION.question,
      reply: 'It is refused.',
    });
  });

  it('drops what was typed once another question takes the place', async () => {
    const [layer] = INVITATIONS.cohorts[0].layers;
    const asking = (question: LayerQuestion) => (
      <StackTeamContext value="team_1">
        <LayerQuestions
          stack={INVITATIONS}
          layer={{ ...layer, questions: [question] }}
          onReveal={vi.fn()}
        />
      </StackTeamContext>
    );
    const { rerender } = render(asking(QUESTION));

    await userEvent.type(screen.getByRole('textbox'), 'It is refused.');
    rerender(asking({ ...QUESTION, question: 'Who sends the invitation?' }));

    expect(
      screen.getByRole('textbox', {
        name: 'Answer “Who sends the invitation?”',
      }),
    ).toHaveValue('');
  });

  it('lets the reviewer say they do not know, and shows no answer before that', async () => {
    shown(QUESTION);

    expect(screen.queryByText(/Expected answer/)).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'I don’t know' }));

    expect(mutate).toHaveBeenLastCalledWith(
      expect.objectContaining({ reply: null }),
    );
  });

  it('shows the verdict, the feedback, the expected answer and where the code shows it', async () => {
    const onReveal = vi.fn();
    shown(
      {
        ...QUESTION,
        answered: {
          questionId: 'c1.l2.q1',
          reply: 'It adds the member.',
          grading: 'graded',
          verdict: 'missed',
          feedback: 'The accept endpoint refuses it with 410.',
          expected: 'It answers 410 and adds no member.',
          outdated: false,
        },
      },
      onReveal,
    );

    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.getByText('It adds the member.')).toBeTruthy();
    expect(screen.getByText('Missed')).toBeTruthy();
    expect(
      screen.getByText('The accept endpoint refuses it with 410.'),
    ).toBeTruthy();
    expect(
      screen.getByText('Expected answer: It answers 410 and adds no member.'),
    ).toBeTruthy();

    await userEvent.click(
      screen.getByRole('button', { name: 'invitation.controller.ts:1' }),
    );
    expect(onReveal).toHaveBeenCalledWith({
      path: 'control-plane/src/invitations/invitation.controller.ts',
      line: 1,
      layerId: 'c1.l2',
    });
  });

  it('asks again, with the earlier words, once the code changed after the answer', async () => {
    shown({
      ...QUESTION,
      answered: {
        questionId: 'c1.l2.q1',
        reply: 'It adds the member.',
        grading: 'graded',
        verdict: 'right',
        feedback: null,
        expected: null,
        outdated: true,
      },
    });

    expect(
      screen.getByText(
        'The code changed after you answered. Please answer again.',
      ),
    ).toBeTruthy();
    expect(screen.queryByText(/Expected answer/)).toBeNull();
    expect(screen.queryByText('Right')).toBeNull();

    await userEvent.click(screen.getByRole('button', { name: 'Check' }));

    expect(mutate).toHaveBeenLastCalledWith(
      expect.objectContaining({ reply: 'It adds the member.' }),
    );
  });

  describe('for a visitor', () => {
    const visiting = (signedIn: boolean) =>
      render(
        <MemoryRouter
          initialEntries={['/w/acme/team/team_1/tasks/task_1/changes']}
        >
          <StackVisitorContext value={{ signedIn }}>
            <LayerQuestionThread
              stack={INVITATIONS}
              question={QUESTION}
              onReveal={vi.fn()}
            />
          </StackVisitorContext>
        </MemoryRouter>,
      );

    it('shows the question and asks an anonymous visitor to log in or create an account', () => {
      visiting(false);

      expect(screen.getByText(QUESTION.question)).toBeInTheDocument();
      expect(screen.getByRole('link', { name: 'Log in' })).toHaveAttribute(
        'href',
        '/login',
      );
      expect(
        screen.getByRole('link', { name: 'create an account' }),
      ).toHaveAttribute('href', '/login');
    });

    it('shows no way to answer', () => {
      visiting(false);

      expect(screen.queryByRole('textbox')).toBeNull();
      expect(screen.queryByRole('button', { name: 'I don’t know' })).toBeNull();
    });

    it('says only team members take part to a signed-in visitor, with no link', () => {
      visiting(true);

      expect(
        screen.getByText('Only team members can answer this question.'),
      ).toBeInTheDocument();
      expect(screen.queryByRole('link')).toBeNull();
    });
  });

  it('shows the expected answer at once while the answer waits for its grade', () => {
    shown({
      ...QUESTION,
      answered: {
        questionId: 'c1.l2.q1',
        reply: 'It adds the member.',
        grading: 'pending',
        verdict: null,
        feedback: null,
        expected: 'It answers 410 and adds no member.',
        outdated: false,
      },
    });

    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.getByRole('status')).toHaveTextContent(
      'Grading your answer…',
    );
    expect(screen.getByText('Grading')).toBeTruthy();
    expect(
      screen.getByText('Expected answer: It answers 410 and adds no member.'),
    ).toBeTruthy();
    expect(screen.queryByText('Missed')).toBeNull();
  });

  it('says when the answer could not be graded, and still shows the expected answer', () => {
    shown({
      ...QUESTION,
      answered: {
        questionId: 'c1.l2.q1',
        reply: 'It adds the member.',
        grading: 'failed',
        verdict: null,
        feedback: null,
        expected: 'It answers 410 and adds no member.',
        outdated: false,
      },
    });

    expect(
      screen.getByText(/Spotlight couldn’t grade your answer\./),
    ).toBeTruthy();
    expect(screen.getByText('Not graded')).toBeTruthy();
    expect(
      screen.getByText('Expected answer: It answers 410 and adds no member.'),
    ).toBeTruthy();
    expect(screen.queryByRole('status')).toBeNull();
  });
});
