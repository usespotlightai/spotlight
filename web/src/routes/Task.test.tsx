import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { CommandsProvider } from '@/components/shell/command/CommandsProvider';
import { Task } from '@/routes/Task';
import { stackWait } from '@/test/fixtures/change-stack-cases';

const opens = (
  open: readonly string[],
  denial = 'between-work-stations',
  skips: Record<string, string[]> = {},
  sendsBack: readonly string[] = [],
) =>
  ['station_0', 'station_1', 'station_2', 'station_3'].map((stationId) => ({
    stationId,
    denial: open.includes(stationId) ? null : denial,
    skips: skips[stationId] ?? [],
    sendsBack: sendsBack.includes(stationId),
  }));

const task = {
  id: 'task_1',
  stationId: 'station_1',
  revision: 2,
  title: 'Fix the queue',
  description: '## Steps\n\nReproduce, then fix.',
  attachments: [],
  handMoves: opens(['station_0', 'station_1', 'station_3']),
  createdAt: '2026-08-04T09:15:00.000Z',
  pullRequests: [],
  blockedBy: [],
  blocks: [],
  related: [],
  blockable: false,
};

const worked = vi.fn((): unknown[] => []);
const journalled = vi.fn((): unknown[] => []);
const moved = vi.fn();
const deleted = vi.fn();
const listed =
  vi.fn<() => { id: string; [key: string]: unknown }[] | undefined>();
const failing = vi.fn<() => boolean>();
const refetch = vi.fn();
const LEON = { id: 'user_1', name: 'Leon', image: null, suspendedAt: null };
const members = vi.fn((): unknown[] => [LEON]);
const stacked = vi.fn((): unknown => ({ latest: null }));

vi.mock('@/hooks/api/useHarnesses', () => ({ useHarnesses: () => ({}) }));

vi.mock('@/hooks/api/useAgentNotes', () => ({
  useAgentNotes: () => ({ data: [] }),
}));

vi.mock('@/hooks/api/useStopRun', () => ({
  useStopRun: () => ({ mutate: () => {} }),
  useStopInFlight: () => false,
}));

vi.mock('@/hooks/api/useTasks', () => ({
  useTasks: () => ({ data: listed() }),
  useTask: (_teamId: string, taskId: string) => ({
    data: listed()?.find((each) => each.id === taskId),
    isPending: listed() === undefined,
    errorUpdateCount: failing() ? 1 : 0,
    isFetching: false,
    refetch,
  }),
}));
vi.mock('@/hooks/api/useEditorConnection', () => ({
  useEditorConnection: () => ({ data: undefined }),
}));
vi.mock('@/hooks/api/useMoveTask', () => ({
  useMoveTask: () => ({ mutate: moved }),
}));
vi.mock('@/hooks/api/useDeleteTask', () => ({
  useDeleteTask: () => ({ mutate: deleted }),
}));
vi.mock('@/hooks/useMe', () => ({
  useMe: () => ({ id: 'user_1', name: 'Leon', image: null }),
}));
vi.mock('@/hooks/api/useMembers', () => ({
  useMembers: () => ({ data: members() }),
}));
vi.mock('@/hooks/api/useAssignTask', () => ({
  useAssignTask: () => ({ mutate: vi.fn() }),
}));
vi.mock('@/hooks/api/useBlockTask', () => ({
  useBlockTask: () => ({ mutate: vi.fn() }),
}));
vi.mock('@/hooks/api/useRepositories', () => ({
  useRepositories: () => ({ data: [] }),
}));
vi.mock('@/hooks/api/useLines', () => ({
  useLines: () => ({
    data: [
      {
        id: 'line_1',
        name: 'Default',
        stations: [
          { id: 'station_0', name: 'Backlog', position: 0, kind: 'backlog' },
          {
            id: 'station_1',
            name: 'Triage',
            position: 1,
            kind: 'work',
            harness: 'claude-code',
            passesTo: ['station_2'],
          },
          {
            id: 'station_2',
            name: 'Spec',
            position: 2,
            kind: 'work',
            harness: 'claude-code',
            passesTo: [],
          },
          {
            id: 'station_3',
            name: 'Completed',
            position: 3,
            kind: 'completed',
          },
        ],
      },
    ],
    isPending: false,
    errorUpdateCount: 0,
  }),
}));
vi.mock('@/hooks/api/useMaintenance', async (original) => ({
  ...(await original<typeof import('@/hooks/api/useMaintenance')>()),
  useTaskCorrections: () => ({ data: [] }),
  useRetractCorrection: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock('@/hooks/api/useSendMessage', () => ({
  useMessagesInFlight: () => [],
}));
vi.mock('@/hooks/api/useTaskRuns', () => ({
  useTaskRuns: () => ({ data: worked() }),
}));
vi.mock('@/hooks/api/useInbox', () => ({
  useInboxItem: () => ({ data: undefined }),
}));
vi.mock('@/hooks/api/useTaskMoves', () => ({
  useTaskMoves: () => ({ data: [] }),
}));
vi.mock('@/hooks/api/useTaskProposals', () => ({
  useTaskProposals: () => ({ data: [] }),
}));
vi.mock('@/hooks/api/useTaskPullRequests', () => ({
  useTaskPullRequests: () => ({ data: [] }),
}));
vi.mock('@/hooks/api/useTaskChangeStack', () => ({
  useTaskChangeStack: () => ({ data: stacked() }),
}));
vi.mock('@/hooks/api/useTaskJournal', () => ({
  useTaskJournal: () => ({
    data: journalled(),
    demand: { runs: [], want: () => {} },
  }),
}));

vi.mock('@/hooks/api/useConfiguration', () => ({
  useConfiguration: () => ({
    data: {
      integrations: [{ integration: 'linear', name: 'Linear', logo: null }],
    },
  }),
}));

vi.mock('@/hooks/api/useWorkspace', () => ({
  useWorkspace: () => ({
    data: { teams: [{ id: 'team_1', name: 'Platform' }] },
    isPending: false,
  }),
}));

const renderAt = (taskId: string) =>
  render(
    <MemoryRouter initialEntries={[`/w/acme/team/team_1/tasks/${taskId}`]}>
      <Routes>
        <Route path="/w/:slug/team/:teamId/tasks/:taskId" element={<Task />} />
      </Routes>
    </MemoryRouter>,
  );

beforeEach(() => {
  localStorage.clear();
  moved.mockClear();
  deleted.mockClear();
  worked.mockReturnValue([]);
  listed.mockReturnValue([task]);
  failing.mockReturnValue(false);
  refetch.mockClear();
  stacked.mockReturnValue({ latest: null });
  members.mockReturnValue([LEON]);
});

const run = (over: Record<string, unknown> = {}) => ({
  id: 'run_1',
  state: 'completed',
  attempt: 1,
  exitCode: 0,
  startedAt: '2026-08-30T09:00:00.000Z',
  updatedAt: '2026-08-30T09:00:56.000Z',
  harness: 'claude-code',
  station: {
    name: 'Implementation',
    color: '#edc12b',
    position: 3,
    count: 5,
  },
  review: null as { state: string; conversationId: string } | null,
  ...over,
});

describe('Task', () => {
  describe('on hold', () => {
    const taken = {
      ...task,
      progress: null,
      hold: {
        by: { id: 'user_1', name: 'Leon', image: null },
        startedAt: new Date().toISOString(),
        runId: 'run_turn',
        heldMoveTo: null,
        chatId: null,
        viewerDrives: true,
        viewerEnds: true,
      },
    };

    it('offers no resume on the task page', () => {
      listed.mockReturnValue([taken]);
      renderAt('task_1');

      expect(screen.queryByRole('button', { name: 'Resume' })).toBeNull();
    });

    it('shows who has the task, and leads to their session', () => {
      listed.mockReturnValue([taken]);
      renderAt('task_1');

      expect(
        screen
          .getAllByRole('link')
          .find((each) => each.textContent.includes('On hold')),
      ).toHaveAttribute('href', '/w/acme/team/team_1/runs/run_turn');
    });

    it('marks the session in Activity', () => {
      listed.mockReturnValue([taken]);
      worked.mockReturnValue([run({ id: 'run_turn', state: 'running' })]);
      renderAt('task_1');

      expect(
        screen.getByRole('link', { name: 'Implementation' }).closest('li'),
      ).toHaveTextContent('On hold');
    });

    it('keeps the task assigned to the person who has it', () => {
      listed.mockReturnValue([taken]);
      renderAt('task_1');

      for (const picker of screen.getAllByRole('button', {
        name: /Assign/,
      })) {
        expect(picker).toBeDisabled();
      }
    });

    it('lets any person move the task, which resumes the line', () => {
      listed.mockReturnValue([
        {
          ...taken,
          hold: {
            ...taken.hold,
            by: { id: 'user_2', name: 'Maya Chen', image: null },
          },
        },
      ]);
      renderAt('task_1');

      expect(screen.getByRole('button', { name: 'Station' })).toBeEnabled();
    });

    it('keeps the task at its station while an agent chat of another person holds it', () => {
      listed.mockReturnValue([
        {
          ...taken,
          hold: {
            ...taken.hold,
            by: { id: 'user_2', name: 'Maya Chen', image: null },
            chatId: 'chat_1',
            viewerDrives: false,
            viewerEnds: false,
          },
        },
      ]);
      renderAt('task_1');

      expect(screen.getByRole('button', { name: 'Station' })).toBeDisabled();
    });
  });

  describe('the runs it has been through', () => {
    it('says nothing while none have been worked', () => {
      worked.mockReturnValue([]);
      renderAt('task_1');

      expect(screen.queryByText('Activity')).not.toBeInTheDocument();
    });

    it('heads the list once there are some', () => {
      worked.mockReturnValue([run(), run({ id: 'run_2' })]);
      renderAt('task_1');

      expect(
        screen.getByRole('heading', { name: 'Activity' }),
      ).toBeInTheDocument();
      expect(screen.getAllByRole('listitem')).toHaveLength(2);
    });

    it('leads to the run’s own page', () => {
      worked.mockReturnValue([run()]);
      renderAt('task_1');

      expect(
        screen.getByRole('link', { name: /Implementation/ }),
      ).toHaveAttribute('href', '/w/acme/team/team_1/runs/run_1');
    });

    it('names the station each ran at', () => {
      worked.mockReturnValue([run()]);
      renderAt('task_1');

      expect(screen.getByText('Implementation')).toBeInTheDocument();
    });

    it('marks each run that put the task to a person', () => {
      worked.mockReturnValue([
        run({
          review: { state: 'pending', conversationId: 'task_1:5' },
          waitingForYou: true,
        }),
        run({ id: 'run_2' }),
        run({
          id: 'run_3',
          review: { state: 'answered', conversationId: 'task_1:0' },
        }),
      ]);
      renderAt('task_1');

      expect(screen.getAllByText('Waiting for you')).toHaveLength(1);
      expect(screen.getByText('Answered')).toBeInTheDocument();
    });

    it('opens the conversation where that run asked', () => {
      worked.mockReturnValue([
        run({
          id: 'run_7',
          review: { state: 'pending', conversationId: 'task_1:5' },
          waitingForYou: true,
        }),
      ]);
      renderAt('task_1');

      expect(
        screen.getByRole('link', { name: /Waiting for you/ }),
      ).toHaveAttribute('href', '/w/acme/inbox/task_1%3A5?run=run_7');
    });

    it('says nothing of a review where none was asked for', () => {
      worked.mockReturnValue([run()]);
      renderAt('task_1');

      expect(screen.queryByText('Waiting for you')).not.toBeInTheDocument();
    });

    it('puts the asking above the run that raised it', () => {
      worked.mockReturnValue([
        run({ id: 'run_2' }),
        run({
          review: { state: 'pending', conversationId: 'task_1:5' },
          waitingForYou: true,
        }),
      ]);
      renderAt('task_1');

      const rows = screen
        .getAllByRole('listitem')
        .map((each) => each.textContent);

      expect(rows[1]).toContain('Waiting for you');
      expect(rows[2]).toContain('Implementation');
    });
  });

  it('links the changes of the newest stack generated for the task', () => {
    stacked.mockReturnValue({
      latest: {
        repository: 'spotlight',
        state: 'ready',
        checkStatus: 'checked',
        added: 61,
        removed: 4,
        waitsFor: null,
      },
    });
    renderAt('task_1');

    const changes = screen.getByRole('link', { name: /Changes/ });

    expect(changes).toHaveAttribute(
      'href',
      '/w/acme/team/team_1/tasks/task_1/changes?repository=spotlight',
    );
    expect(changes).toHaveTextContent('+61');
    expect(changes).toHaveTextContent('−4');
  });

  it('says what the newest change stack waits for, also to a page that is newer than its server', () => {
    const latest = {
      repository: 'spotlight',
      state: 'generating' as const,
      checkStatus: null,
      added: 61,
      removed: 4,
    };
    const words = /^Waiting for another change stack/;

    stacked.mockReturnValue({
      latest: { ...latest, waitsFor: stackWait('shared-draft') },
    });
    const { unmount } = renderAt('task_1');
    expect(screen.getByText(words)).toBeInTheDocument();
    unmount();

    stacked.mockReturnValue({ latest });
    renderAt('task_1');
    expect(screen.getByRole('link', { name: /Changes/ })).toBeInTheDocument();
    expect(screen.queryByText(words)).toBeNull();
  });

  it('offers no change stack where none was generated', () => {
    renderAt('task_1');

    expect(
      screen.queryByRole('link', { name: /Changes/ }),
    ).not.toBeInTheDocument();
  });

  it('leads with the task title', () => {
    renderAt('task_1');

    expect(
      screen.getByRole('heading', { level: 1, name: 'Fix the queue' }),
    ).toBeInTheDocument();
  });

  it('opens the task’s workspace in VS Code', () => {
    renderAt('task_1');

    expect(
      screen.getByRole('link', { name: 'Open in VS Code' }),
    ).toHaveAttribute(
      'href',
      'vscode://vscode-remote/ssh-remote+task-task_1.acme.spotlight/workspace',
    );
  });

  it('names the line it came from in the breadcrumbs', () => {
    renderAt('task_1');

    expect(screen.getByRole('link', { name: 'Default' })).toHaveAttribute(
      'href',
      '/w/acme/team/team_1/lines/line_1',
    );
  });

  it('names the station it is at', () => {
    renderAt('task_1');

    expect(screen.getByRole('button', { name: /Station/ })).toHaveTextContent(
      'Triage',
    );
  });

  it('lists what a task is blocked by and what it blocks, each leading to its task', () => {
    listed.mockReturnValue([
      {
        ...task,
        stationId: 'station_0',
        blockedBy: [
          { id: 'task_0', title: 'Web 1/4', teamId: 'team_1', station: null },
        ],
        blocks: [
          { id: 'task_2', title: 'Web 3/4', teamId: 'team_1', station: null },
        ],
      },
    ]);
    renderAt('task_1');

    expect(screen.getByRole('button', { name: /Station/ })).toHaveTextContent(
      'Blocked',
    );

    const blockedBy = screen.getByRole('heading', { name: 'Blocked by' });
    const blocks = screen.getByRole('heading', { name: 'Blocks' });

    expect(blockedBy.parentElement).toHaveTextContent('Web 1/4');
    expect(blocks.parentElement).toHaveTextContent('Web 3/4');
    expect(screen.getByRole('link', { name: 'Web 1/4' })).toHaveAttribute(
      'href',
      '/w/acme/team/team_1/tasks/task_0',
    );
    expect(screen.getByRole('link', { name: 'Web 3/4' })).toHaveAttribute(
      'href',
      '/w/acme/team/team_1/tasks/task_2',
    );
  });

  it('lists a link whose blocker is completed under Related, and calls the task blocked no more', () => {
    listed.mockReturnValue([
      {
        ...task,
        related: [
          { id: 'task_0', title: 'Web 1/4', teamId: 'team_1', station: null },
        ],
      },
    ]);
    renderAt('task_1');

    expect(
      screen.getByRole('heading', { name: 'Related' }).parentElement,
    ).toHaveTextContent('Web 1/4');
    expect(
      screen.queryByRole('heading', { name: 'Blocks' }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /Station/ }),
    ).not.toHaveTextContent('Blocked');
  });

  it('moves the task to a station picked from the sidebar', async () => {
    const user = userEvent.setup();
    renderAt('task_1');

    await user.click(screen.getByRole('button', { name: /Station/ }));
    await screen.findByRole('menu');
    await user.click(screen.getByRole('menuitemradio', { name: 'Backlog' }));

    expect(moved).toHaveBeenCalledWith({
      teamId: 'team_1',
      lineId: 'line_1',
      taskId: 'task_1',
      revision: 2,
      stationId: 'station_0',
      afterTaskId: null,
    });
  });

  it('shows every station, and says why a person may not move the task to one', async () => {
    const user = userEvent.setup();
    renderAt('task_1');

    await user.click(screen.getByRole('button', { name: /Station/ }));
    await screen.findByRole('menu');

    expect(
      screen.getAllByRole('menuitemradio').map((each) => each.textContent),
    ).toEqual([
      'Backlog',
      'Triage',
      'SpecOnly a run can move the task here',
      'Completed',
    ]);
    expect(screen.getByRole('menuitemradio', { name: 'Spec' })).toHaveAttribute(
      'aria-disabled',
      'true',
    );
    expect(
      screen.getByRole('menuitemradio', { name: 'Backlog' }),
    ).not.toHaveAttribute('aria-disabled', 'true');
  });

  it('offers a work station where the server lets the task pass on there', async () => {
    const user = userEvent.setup();
    listed.mockReturnValue([
      {
        ...task,
        handMoves: opens(['station_0', 'station_1', 'station_2', 'station_3']),
      },
    ]);
    renderAt('task_1');

    await user.click(screen.getByRole('button', { name: /Station/ }));
    await screen.findByRole('menu');

    expect(
      screen.getAllByRole('menuitemradio').map((each) => each.textContent),
    ).toEqual(['Backlog', 'Triage', 'Spec', 'Completed']);
    expect(
      screen.getByRole('menuitemradio', { name: 'Spec' }),
    ).not.toHaveAttribute('aria-disabled', 'true');
  });

  it('sends a finished task back to an earlier station, with the reason the person gives', async () => {
    const user = userEvent.setup();
    listed.mockReturnValue([
      {
        ...task,
        stationId: 'station_2',
        finished: true,
        handMoves: opens(
          ['station_0', 'station_1', 'station_2', 'station_3'],
          'between-work-stations',
          {},
          ['station_1'],
        ),
      },
    ]);
    renderAt('task_1');

    await user.click(screen.getByRole('button', { name: /Station/ }));
    await screen.findByRole('menu');

    expect(
      screen.getByRole('menuitemradio', { name: 'Triage' }),
    ).toHaveAccessibleDescription('Sends the task back with a reason');

    await user.click(screen.getByRole('menuitemradio', { name: 'Triage' }));
    await user.type(
      await screen.findByRole('textbox', { name: 'Reason' }),
      'The pull request conflicts with main.',
    );
    await user.click(screen.getByRole('button', { name: 'Send back' }));

    expect(moved).toHaveBeenCalledWith({
      teamId: 'team_1',
      lineId: 'line_1',
      taskId: 'task_1',
      revision: 2,
      stationId: 'station_1',
      afterTaskId: null,
      reason: 'The pull request conflicts with main.',
    });
  });

  it('says which stations a move from the backlog skips', async () => {
    const user = userEvent.setup();
    listed.mockReturnValue([
      {
        ...task,
        stationId: 'station_0',
        handMoves: opens(
          ['station_0', 'station_1', 'station_2', 'station_3'],
          'between-work-stations',
          { station_2: ['station_1'] },
        ),
      },
    ]);
    renderAt('task_1');

    await user.click(screen.getByRole('button', { name: /Station/ }));
    await screen.findByRole('menu');

    expect(
      screen.getByRole('menuitemradio', { name: 'Spec' }),
    ).toHaveAccessibleDescription('Skips Triage');
    expect(
      screen.getByRole('menuitemradio', { name: 'Triage' }),
    ).not.toHaveAccessibleDescription();
  });

  it('keeps a completed task where it is, and says why', async () => {
    const user = userEvent.setup();
    listed.mockReturnValue([
      {
        ...task,
        stationId: 'station_3',
        handMoves: opens(['station_3'], 'out-of-completed'),
      },
    ]);
    renderAt('task_1');

    await user.click(screen.getByRole('button', { name: /Station/ }));
    await screen.findByRole('menu');

    const options = screen.getAllByRole('menuitemradio');
    expect(options).toHaveLength(1);
    expect(options[0]).toHaveAccessibleName('Completed');
    expect(options[0]).toHaveAccessibleDescription(
      'Completed tasks stay complete',
    );
  });

  describe('moving a task in progress to the completed station', () => {
    const complete = async (user: ReturnType<typeof userEvent.setup>) => {
      await user.click(screen.getByRole('button', { name: /Station/ }));
      await screen.findByRole('menu');
      await user.click(
        screen.getByRole('menuitemradio', { name: 'Completed' }),
      );
    };

    beforeEach(() => {
      listed.mockReturnValue([{ ...task, progress: 'in-progress' }]);
    });

    it('says the run stops and unpushed changes are lost, before it moves', async () => {
      const user = userEvent.setup();
      renderAt('task_1');

      await complete(user);

      expect(
        await screen.findByRole('heading', {
          name: 'Move "Fix the queue" to Completed?',
        }),
      ).toBeInTheDocument();
      expect(
        screen.getByText(
          /stops the active run. Any unpushed changes will be lost/,
        ),
      ).toBeInTheDocument();
      expect(moved).not.toHaveBeenCalled();
    });

    it('moves the task once the person confirms', async () => {
      const user = userEvent.setup();
      renderAt('task_1');

      await complete(user);
      await user.click(
        await screen.findByRole('button', { name: 'Stop run and move' }),
      );

      expect(moved).toHaveBeenCalledWith({
        teamId: 'team_1',
        lineId: 'line_1',
        taskId: 'task_1',
        revision: 2,
        stationId: 'station_3',
        afterTaskId: null,
      });
    });

    it('keeps the task running when the person declines', async () => {
      const user = userEvent.setup();
      renderAt('task_1');

      await complete(user);
      await user.click(
        await screen.findByRole('button', { name: 'Keep running' }),
      );

      expect(moved).not.toHaveBeenCalled();
    });

    it('asks nothing for a task that no run works', async () => {
      const user = userEvent.setup();
      listed.mockReturnValue([task]);
      renderAt('task_1');

      await complete(user);

      expect(moved).toHaveBeenCalledWith(
        expect.objectContaining({ stationId: 'station_3' }),
      );
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });
  });

  it('confirms before taking a task away', async () => {
    const user = userEvent.setup();
    renderAt('task_1');

    await user.click(screen.getByRole('button', { name: 'Task options' }));
    await screen.findByRole('menu');
    await user.click(screen.getByRole('menuitem', { name: /Delete task/ }));

    expect(
      await screen.findByRole('heading', { name: /Delete/ }),
    ).toBeInTheDocument();
    expect(deleted).not.toHaveBeenCalled();
  });

  it('takes the task away once the person confirms', async () => {
    const user = userEvent.setup();
    renderAt('task_1');

    await user.click(screen.getByRole('button', { name: 'Task options' }));
    await screen.findByRole('menu');
    await user.click(screen.getByRole('menuitem', { name: /Delete task/ }));
    await user.click(
      await screen.findByRole('button', { name: 'Delete task' }),
    );

    expect(deleted).toHaveBeenCalledWith(
      { teamId: 'team_1', taskId: 'task_1' },
      expect.anything(),
    );
  });

  it('keeps the task when the person declines', async () => {
    const user = userEvent.setup();
    renderAt('task_1');

    await user.click(screen.getByRole('button', { name: 'Task options' }));
    await screen.findByRole('menu');
    await user.click(screen.getByRole('menuitem', { name: /Delete task/ }));
    await user.click(await screen.findByRole('button', { name: 'Keep it' }));

    expect(deleted).not.toHaveBeenCalled();
  });

  describe('deleting a task in progress', () => {
    const removing = async (user: ReturnType<typeof userEvent.setup>) => {
      await user.click(screen.getByRole('button', { name: 'Task options' }));
      await screen.findByRole('menu');
      await user.click(screen.getByRole('menuitem', { name: /Delete task/ }));
    };

    beforeEach(() => {
      listed.mockReturnValue([{ ...task, progress: 'in-progress' }]);
    });

    it('says the run stops and unpushed changes are lost, and wraps a long title', async () => {
      const user = userEvent.setup();
      renderAt('task_1');

      await removing(user);

      expect(
        await screen.findByRole('heading', { name: 'Delete "Fix the queue"?' }),
      ).toHaveClass('wrap-anywhere');
      expect(
        screen.getByText(
          /Deleting this task stops the active run and deletes the task’s station notes. Any unpushed changes will be lost./,
        ),
      ).toBeInTheDocument();
    });

    it('deletes the task once the person confirms', async () => {
      const user = userEvent.setup();
      renderAt('task_1');

      await removing(user);
      await user.click(
        await screen.findByRole('button', { name: 'Stop run and delete' }),
      );

      expect(deleted).toHaveBeenCalledWith(
        { teamId: 'team_1', taskId: 'task_1' },
        expect.anything(),
      );
    });

    it('names no run for a task that no run works', async () => {
      const user = userEvent.setup();
      listed.mockReturnValue([task]);
      renderAt('task_1');

      await removing(user);

      expect(
        await screen.findByText(/deletes the task’s station notes/),
      ).not.toHaveTextContent(/stops the active run/);
    });
  });

  it('says so when there is no task at that address', () => {
    renderAt('task_missing');

    expect(
      screen.getByRole('heading', { name: 'Task not found' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open the team' })).toHaveAttribute(
      'href',
      '/w/acme/team/team_1',
    );
  });

  it('keeps the shape of a task while it loads, keeping what never changes', () => {
    listed.mockReturnValue(undefined);

    renderAt('task_1');

    expect(
      screen.getByRole('status', { name: 'Loading task' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'Properties' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('heading', { name: 'Task not found' }),
    ).not.toBeInTheDocument();
  });

  it('says the task could not be loaded, and tries again on request', async () => {
    const user = userEvent.setup();
    listed.mockReturnValue(undefined);
    failing.mockReturnValue(true);

    renderAt('task_1');

    expect(screen.getByRole('alert')).toHaveTextContent(
      'Couldn’t load the task.',
    );
    expect(screen.queryByRole('status')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Try again' }));

    expect(refetch).toHaveBeenCalled();
  });

  it('keeps the task up when a later refresh fails', () => {
    failing.mockReturnValue(true);

    renderAt('task_1');

    expect(
      screen.getByRole('heading', { level: 1, name: 'Fix the queue' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  describe('keyboard', () => {
    const renderWithKeys = () =>
      render(
        <CommandsProvider>
          <MemoryRouter initialEntries={['/w/acme/team/team_1/tasks/task_1']}>
            <Routes>
              <Route
                path="/w/:slug/team/:teamId/tasks/:taskId"
                element={<Task />}
              />
            </Routes>
          </MemoryRouter>
        </CommandsProvider>,
      );

    const press = (key: string, init: KeyboardEventInit = {}) =>
      fireEvent.keyDown(document.activeElement ?? document.body, {
        key,
        ...init,
      });

    it('opens the stations to move to with S', async () => {
      renderWithKeys();

      press('s');

      expect(
        await screen.findByRole('menuitemradio', { name: 'Backlog' }),
      ).toBeInTheDocument();
    });

    it('opens the assignees with A', async () => {
      renderWithKeys();

      press('a');

      expect(
        await screen.findByRole('menuitem', { name: /No assignee/ }),
      ).toBeInTheDocument();
    });

    it('offers no one who is suspended as assignee, but still shows who has the task', async () => {
      const person = (
        id: string,
        name: string,
        suspendedAt: string | null,
      ) => ({
        id,
        name,
        image: null,
        suspendedAt,
      });
      const since = '2026-08-04T09:15:00.000Z';
      members.mockReturnValue([
        person('user_1', 'Leon', null),
        person('user_2', 'Maya Chen', since),
        person('user_3', 'Priya Nair', since),
      ]);
      listed.mockReturnValue([
        { ...task, assignee: { id: 'user_2', name: 'Maya Chen', image: null } },
      ]);
      renderWithKeys();

      press('a');

      expect(
        await screen.findByRole('menuitem', { name: /Leon/ }),
      ).toBeInTheDocument();
      expect(
        screen.getByRole('menuitem', { name: /Maya Chen/ }),
      ).toBeInTheDocument();
      expect(screen.queryByRole('menuitem', { name: /Priya Nair/ })).toBeNull();
    });

    it('asks before it deletes the task with Command Backspace', async () => {
      renderWithKeys();

      press('Backspace', { metaKey: true });

      expect(
        await screen.findByRole('heading', { name: /Delete/ }),
      ).toBeInTheDocument();
      expect(deleted).not.toHaveBeenCalled();
    });

    it('shows the key in the task options', async () => {
      const user = userEvent.setup();
      renderWithKeys();

      await user.click(screen.getByRole('button', { name: 'Task options' }));

      expect(
        await screen.findByRole('menuitem', { name: /Delete task/ }),
      ).toHaveTextContent(/⌘⌫|Ctrl\s*Backspace/);
    });
  });
});

describe('where a task came from', () => {
  it('names the integration that opened it, with a link to the team integrations', () => {
    listed.mockReturnValue([{ ...task, source: 'linear' }]);

    renderAt('task_1');

    expect(screen.getByRole('link', { name: 'Linear' })).toHaveAttribute(
      'href',
      '/w/acme/settings/team/team_1/integrations',
    );
  });

  it('names no source for a task a person created', () => {
    listed.mockReturnValue([{ ...task, source: null }]);

    renderAt('task_1');

    expect(
      screen.queryByRole('link', { name: 'Linear' }),
    ).not.toBeInTheDocument();
  });
});
