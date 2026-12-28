import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { TaskCorrections } from '@/components/features/maintenance/TaskCorrections';
import type { TaskCorrection } from '@/lib/maintenance';

const retract = vi.fn();
let listed: TaskCorrection[] = [];
let failure: Error | null = null;

vi.mock('@/hooks/api/useMaintenance', () => ({
  useTaskCorrections: () => ({ data: listed }),
  useRetractCorrection: () => ({
    mutate: retract,
    isPending: false,
    isError: failure !== null,
    error: failure,
  }),
}));

const sentBack = (over: Partial<TaskCorrection> = {}): TaskCorrection => ({
  id: 'corr_1',
  source: 'review-comment',
  text: 'Add a test that fails without this change.',
  at: '2026-12-11T20:46:44.000Z',
  retracted: false,
  retraction: null,
  causeUnknown: false,
  mayChange: true,
  ...over,
});

describe('TaskCorrections (R11-P3-23)', () => {
  beforeEach(() => {
    failure = null;
    retract.mockClear();
  });

  it('retracts a correction the team made by mistake', async () => {
    listed = [sentBack()];
    render(<TaskCorrections teamId="team_1" taskId="task_1" />);

    await userEvent.click(
      screen.getByRole('button', { name: 'Not the agent’s fault' }),
    );

    expect(retract).toHaveBeenCalledWith({
      teamId: 'team_1',
      taskId: 'task_1',
      correctionId: 'corr_1',
      retracted: true,
    });
  });

  it('says a retracted correction no longer counts, and undoes it', async () => {
    listed = [sentBack({ retracted: true })];
    render(<TaskCorrections teamId="team_1" taskId="task_1" />);

    expect(
      screen.getByText('Not counted against the agent.'),
    ).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));

    expect(retract).toHaveBeenCalledWith(
      expect.objectContaining({ correctionId: 'corr_1', retracted: false }),
    );
  });

  it.each([
    [false, 'Not the agent’s fault'],
    [true, 'Undo'],
  ])(
    'tells a person who is not on the team that they cannot change it (retracted: %s)',
    (retracted, name) => {
      listed = [sentBack({ retracted, mayChange: false })];
      render(<TaskCorrections teamId="team_1" taskId="task_1" />);

      expect(
        screen.getByRole('button', {
          name,
          description:
            'Only members of the team and workspace admins can retract or restore its corrections.',
        }),
      ).toBeDisabled();
    },
  );

  it('says when GitHub never told whether main moved under it, and still lets the team retract it (R11-P3-30)', () => {
    listed = [sentBack({ causeUnknown: true })];
    render(<TaskCorrections teamId="team_1" taskId="task_1" />);

    expect(
      screen.getByText(
        'GitHub didn’t confirm whether the main branch changed.',
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Not the agent’s fault' }),
    ).toBeInTheDocument();
  });

  it('shows nothing when no correction counts against the task', () => {
    listed = [];
    const { container } = render(
      <TaskCorrections teamId="team_1" taskId="task_1" />,
    );

    expect(container).toBeEmptyDOMElement();
  });

  it('says why a retraction failed', () => {
    listed = [sentBack()];
    failure = new Error('The correction changed meanwhile.');
    render(<TaskCorrections teamId="team_1" taskId="task_1" />);

    expect(screen.getByRole('alert')).toHaveTextContent(
      'The correction changed meanwhile.',
    );
  });
});
