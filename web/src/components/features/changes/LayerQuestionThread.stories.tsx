import type { Decorator, Meta, StoryObj } from '@storybook/react-vite';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { expect } from 'storybook/test';

import { LayerQuestionThread } from '@/components/features/changes/LayerQuestionThread';
import type { LayerQuestion, QuestionAnswer } from '@/lib/change-stack';
import { StackTeamContext } from '@/lib/review-context';
import { INVITATIONS } from '@/test/fixtures/change-stack';

const QUESTION: LayerQuestion = {
  id: 'c1.l2.q1',
  question: 'What happens when someone accepts an expired invitation?',
  hunks: ['h1', 'h2'],
  answered: null,
};

const ANSWER_LABEL = `Answer “${QUESTION.question}”`;

const ANSWER: QuestionAnswer = {
  questionId: 'c1.l2.q1',
  reply: 'It adds the member.',
  grading: 'pending',
  verdict: null,
  feedback: null,
  expected: 'It answers 410 and adds no member.',
  outdated: false,
};

const onTeam: Decorator = (Story) => (
  <QueryClientProvider client={new QueryClient()}>
    <StackTeamContext value="team_1">
      <div className="max-w-md p-4">
        <Story />
      </div>
    </StackTeamContext>
  </QueryClientProvider>
);

const meta = {
  title: 'Team/Runs/Change stack/Question',
  component: LayerQuestionThread,
  args: { stack: INVITATIONS, question: QUESTION, onReveal: () => {} },
  decorators: [onTeam],
} satisfies Meta<typeof LayerQuestionThread>;

export default meta;

type Story = StoryObj<typeof meta>;

export const Unanswered: Story = {
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole('region', {
        name: `Question: ${QUESTION.question}`,
      }),
    ).toBeVisible();
    await expect(
      canvas.getByRole('textbox', { name: ANSWER_LABEL }),
    ).toBeVisible();
  },
};

export const Grading: Story = {
  args: { question: { ...QUESTION, answered: ANSWER } },
  play: async ({ canvas }) => {
    await expect(await canvas.findByText('Grading your answer…')).toBeVisible();
  },
};

export const Graded: Story = {
  args: {
    question: {
      ...QUESTION,
      answered: {
        ...ANSWER,
        grading: 'graded',
        verdict: 'missed',
        feedback: 'The accept endpoint refuses it with 410.',
      },
    },
  },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText('The accept endpoint refuses it with 410.'),
    ).toBeVisible();
  },
};

export const NotGraded: Story = {
  name: 'Not graded',
  args: {
    question: { ...QUESTION, answered: { ...ANSWER, grading: 'failed' } },
  },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText(/couldn’t grade your answer/),
    ).toBeVisible();
  },
};

export const AnsweredIDontKnow: Story = {
  name: 'Answered “I don’t know”',
  args: { question: { ...QUESTION, answered: { ...ANSWER, reply: '' } } },
  play: async ({ canvas }) => {
    await expect(await canvas.findByText('I don’t know.')).toBeVisible();
  },
};

export const CodeChangedAfterTheAnswer: Story = {
  args: {
    question: { ...QUESTION, answered: { ...ANSWER, outdated: true } },
  },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText(
        'The code changed after you answered. Please answer again.',
      ),
    ).toBeVisible();
    await expect(
      canvas.getByRole('textbox', { name: ANSWER_LABEL }),
    ).toBeVisible();
  },
};
