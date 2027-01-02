import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { CommandsProvider } from '@/components/shell/command/CommandsProvider';
import { WorkspaceContextMenu } from '@/components/shell/context-menu/WorkspaceContextMenu';
import { useCommands } from '@/hooks/useCommands';
import { LineBoard } from '@/routes/LineBoard';
import { htmlElement } from '@/test/elements';

const line = {
  id: 'line_1',
  name: 'Default',
  stations: [
    { id: 'station_0', name: 'Backlog', position: 0, kind: 'backlog' },
    { id: 'station_1', name: 'Triage', position: 1, kind: 'work' },
    { id: 'station_2', name: 'Spec', position: 2, kind: 'work' },
    { id: 'station_3', name: 'Implementation', position: 3, kind: 'work' },
    { id: 'station_4', name: 'Code Review', position: 4, kind: 'work' },
    { id: 'station_5', name: 'Completed', position: 5, kind: 'completed' },
  ],
};

vi.mock('@/hooks/api/useRepositories', () => ({
  useRepositories: () => ({ data: [] }),
}));
const lined = vi.fn<(...args: unknown[]) => unknown>();
const linesFailing = vi.fn<() => boolean>();
const refetchLines = vi.fn();

vi.mock('@/hooks/api/useLines', () => ({
  useLines: () => ({
    data: lined(),
    isPending: lined() === undefined,
    errorUpdateCount: linesFailing() ? 1 : 0,
    isFetching: false,
    refetch: refetchLines,
  }),
}));
vi.mock('@/hooks/api/useWorkspace', () => ({
  useWorkspace: () => ({
    data: { teams: [{ id: 'team_1', name: 'Platform' }] },
    isPending: false,
  }),
}));
vi.mock('@/hooks/api/useMembers', () => ({
  useMembers: () => ({ data: [] }),
}));

vi.mock('@/hooks/useMe', () => ({
  useMe: () => ({ id: 'user_1', name: 'Leon', image: null }),
}));

vi.mock('@/hooks/api/useAssignTask', () => ({
  useAssignTask: () => ({ mutate: vi.fn() }),
}));

const opens = (open: readonly string[], denial = 'between-work-stations') =>
  line.stations.map(({ id }) => ({
    stationId: id,
    denial: open.includes(id) ? null : denial,
    skips: [],
    sendsBack: false,
  }));

const AT_WORK = (stationId: string) =>
  opens(['station_0', stationId, 'station_5']);

const tasks = [
  {
    id: 'task_1',
    stationId: 'station_1',
    revision: 2,
    title: 'Fix the queue',
    description: null,
    createdAt: '2026-08-04T09:15:00.000Z',
    handMoves: AT_WORK('station_1'),
    blockedBy: [],
    blocks: [],
    related: [],
    pullRequests: [],
  },
  {
    id: 'task_2',
    stationId: 'station_2',
    title: 'Sort the inbox',
    description: null,
    createdAt: '2026-08-05T09:15:00.000Z',
    handMoves: AT_WORK('station_2'),
    blockedBy: [],
    blocks: [],
    related: [],
    pullRequests: [],
  },
  {
    id: 'task_3',
    stationId: 'station_1',
    title: 'Drain the backlog',
    description: null,
    createdAt: '2026-08-06T09:15:00.000Z',
    handMoves: AT_WORK('station_1'),
    blockedBy: [],
    blocks: [],
    related: [],
    pullRequests: [],
  },
  {
    id: 'task_4',
    stationId: 'station_0',
    title: 'Groom the idea',
    description: null,
    createdAt: '2026-08-07T09:15:00.000Z',
    handMoves: opens(line.stations.map(({ id }) => id)),
    blockedBy: [],
    blocks: [],
    related: [],
    pullRequests: [],
  },
];

const added = vi.fn();
const moved = vi.fn();
const listed = vi.fn<(...args: unknown[]) => unknown>();
const tasksFailing = vi.fn<() => boolean>();
const refetchTasks = vi.fn();

vi.mock('@/hooks/api/useTasks', () => ({
  useTasks: () => ({
    data: listed(),
    isPending: listed() === undefined,
    errorUpdateCount: tasksFailing() ? 1 : 0,
    isFetching: false,
    refetch: refetchTasks,
  }),
  useCompletedTasks: () => ({
    data: [],
    isPending: false,
    errorUpdateCount: 0,
    isFetching: false,
    refetch: vi.fn(),
    more: { available: false, loading: false, load: vi.fn() },
  }),
}));
vi.mock('@/hooks/api/useTaskPullRequests', () => ({
  useBoardPullRequests: () => new Map(),
}));

vi.mock('@/hooks/api/useAddTask', () => ({
  useAddTask: () => ({ mutateAsync: added }),
}));
vi.mock('@/hooks/api/useMoveTask', () => ({
  useMoveTask: () => ({ mutate: moved }),
}));
const renderAt = (lineId: string) =>
  render(
    <MemoryRouter initialEntries={[`/w/acme/team/team_1/lines/${lineId}`]}>
      <Routes>
        <Route
          path="/w/:slug/team/:teamId/lines/:lineId"
          element={<LineBoard />}
        />
      </Routes>
    </MemoryRouter>,
  );

const palette = vi.fn();

function PaletteStub() {
  useCommands([{ id: 'palette.open', run: palette }]);

  return null;
}

const renderWithCommands = () =>
  render(
    <CommandsProvider>
      <PaletteStub />
      <MemoryRouter initialEntries={['/w/acme/team/team_1/lines/line_1']}>
        <Routes>
          <Route
            path="/w/:slug/team/:teamId/lines/:lineId"
            element={<LineBoard />}
          />
        </Routes>
      </MemoryRouter>
    </CommandsProvider>,
  );

const sections = () =>
  Array.from(document.querySelectorAll('[data-slot="station-section"]'));

const named = () =>
  sections().map((section) => section.querySelector('h2')?.textContent);

describe('LineBoard', () => {
  it('does not open the backlog', () => {
    renderAt('line_1');

    expect(
      screen.queryByRole('link', { name: 'Backlog' }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Triage' })).toBeInTheDocument();
  });

  beforeEach(() => {
    localStorage.clear();
    added.mockClear();
    moved.mockClear();
    palette.mockClear();
    lined.mockReturnValue([line]);
    linesFailing.mockReturnValue(false);
    refetchLines.mockClear();
    listed.mockReturnValue(tasks);
    tasksFailing.mockReturnValue(false);
    refetchTasks.mockClear();
  });

  it('keeps the shape of a station while the line loads, keeping what never changes', () => {
    lined.mockReturnValue(undefined);

    renderAt('line_1');

    expect(
      screen.getByRole('status', { name: 'Loading line' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Active' })).toBeInTheDocument();
    expect(sections()).toHaveLength(0);
    expect(
      screen.queryByRole('heading', { name: 'Line not found' }),
    ).not.toBeInTheDocument();
  });

  it('names the line while its tasks are still loading', () => {
    listed.mockReturnValue(undefined);

    renderAt('line_1');

    expect(
      screen.getByRole('status', { name: 'Loading line' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('heading', { level: 1, name: 'Default' }),
    ).toBeInTheDocument();
  });

  it('says the line could not be loaded, and tries again on request', async () => {
    const user = userEvent.setup();
    lined.mockReturnValue(undefined);
    linesFailing.mockReturnValue(true);

    renderAt('line_1');

    expect(screen.getByRole('alert')).toHaveTextContent(
      'Couldn’t load the line.',
    );
    expect(screen.queryByRole('status')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Try again' }));

    expect(refetchLines).toHaveBeenCalled();
  });

  it('says the tasks could not be loaded, and tries again on request', async () => {
    const user = userEvent.setup();
    listed.mockReturnValue(undefined);
    tasksFailing.mockReturnValue(true);

    renderAt('line_1');

    expect(screen.getByRole('alert')).toHaveTextContent(
      'Couldn’t load the tasks.',
    );

    await user.click(screen.getByRole('button', { name: 'Try again' }));

    expect(refetchTasks).toHaveBeenCalled();
  });

  it('keeps the board up when a later refresh fails', () => {
    tasksFailing.mockReturnValue(true);

    renderAt('line_1');

    expect(sections()).toHaveLength(4);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('shows only the stations when the line has no tasks', () => {
    listed.mockReturnValue([]);

    renderAt('line_1');

    expect(sections()).toHaveLength(4);
    expect(screen.queryByText('No tasks')).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Create a task' }),
    ).not.toBeInTheDocument();
  });

  it('gives every station its own section, in board order', () => {
    renderAt('line_1');

    expect(sections()).toHaveLength(4);
    expect(named()).toEqual([
      'Triage',
      'Spec',
      'Implementation',
      'Code Review',
    ]);
  });

  it('names the team and the line it is showing', () => {
    renderAt('line_1');

    expect(
      screen.getByRole('navigation', { name: 'Breadcrumb' }),
    ).toHaveTextContent(/Platform\s*Default/);
    expect(
      screen.getByRole('heading', { level: 1, name: 'Default' }),
    ).toBeInTheDocument();
  });

  it('collapses a station and leaves the others open', async () => {
    const user = userEvent.setup();
    renderAt('line_1');

    await user.click(screen.getByRole('button', { name: 'Triage' }));

    expect(screen.getByRole('button', { name: 'Triage' })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    expect(screen.getByRole('button', { name: 'Spec' })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
  });

  it('adds the task to the station whose plus was pressed', async () => {
    const user = userEvent.setup();
    renderAt('line_1');

    await user.click(screen.getByRole('button', { name: 'Add task to Spec' }));

    const heading = await screen.findByRole('heading', { name: /New task/ });
    expect(heading).toHaveTextContent('Spec');

    await user.type(
      screen.getByRole('textbox', { name: 'Task title' }),
      'Write the spec',
    );
    await user.click(screen.getByRole('button', { name: 'Create task' }));

    expect(added).toHaveBeenCalledWith({
      teamId: 'team_1',
      line,
      stationId: 'station_2',
      task: { title: 'Write the spec', description: '', attachments: [] },
    });
  });

  it('puts each task at the station it belongs to', () => {
    renderAt('line_1');

    const triage = sections().at(0);
    const spec = sections().at(1);

    expect(triage?.textContent).toContain('Fix the queue');
    expect(spec?.textContent).not.toContain('Fix the queue');
  });

  it('marks a task a person put on hold', () => {
    listed.mockReturnValue([
      {
        ...tasks[0],
        hold: {
          by: { id: 'user_2', name: 'Maya', image: null },
          startedAt: '2026-08-04T10:00:00.000Z',
          runId: 'run_1',
          heldMoveTo: null,
          chatId: null,
        },
      },
    ]);
    renderAt('line_1');

    expect(sections()[0]?.textContent).toContain('On hold');
  });

  it('counts the tasks a station has', () => {
    renderAt('line_1');

    expect(sections()[0]?.textContent).toContain('2');
  });

  it('fills each station’s icon by how far along the line it is', () => {
    renderAt('line_1');

    expect(
      sections().map(
        (section) =>
          section.querySelector('[data-slot="station-icon"] path') !== null,
      ),
    ).toEqual([true, true, true, true]);
  });

  it('shows nothing to act on until a task is picked', () => {
    renderAt('line_1');

    expect(
      document.querySelector('[data-slot="selection-bar"]'),
    ).not.toBeInTheDocument();
  });

  it('offers the actions of the palette once a task is picked', async () => {
    const user = userEvent.setup();
    renderWithCommands();

    await user.click(
      screen.getByRole('checkbox', { name: 'Select Fix the queue' }),
    );
    await user.click(screen.getByRole('button', { name: /Actions/ }));

    expect(screen.getByText('1 selected')).toBeInTheDocument();
    expect(palette).toHaveBeenCalledTimes(1);
  });

  it('moves a task further along to the backlog or to completed from the palette', async () => {
    const user = userEvent.setup();
    renderWithCommands();

    await user.click(
      screen.getByRole('checkbox', { name: 'Select Fix the queue' }),
    );
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'd' });

    expect(moved).toHaveBeenCalledWith(
      expect.objectContaining({ taskId: 'task_1', stationId: 'station_5' }),
    );
  });

  it('starts a task waiting in the backlog', async () => {
    const user = userEvent.setup();
    renderWithCommands();

    await user.click(screen.getByRole('button', { name: 'Backlog' }));
    await user.click(
      screen.getByRole('checkbox', { name: 'Select Groom the idea' }),
    );
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 's' });

    expect(moved).toHaveBeenCalledWith(
      expect.objectContaining({ stationId: 'station_1' }),
    );
  });

  it('offers no move for a task that is completed', async () => {
    const user = userEvent.setup();
    listed.mockReturnValue([
      ...tasks,
      {
        id: 'task_5',
        stationId: 'station_5',
        title: 'Ship the fix',
        description: null,
        createdAt: '2026-08-08T09:15:00.000Z',
        handMoves: opens(['station_5'], 'out-of-completed'),
        blockedBy: [],
        blocks: [],
        related: [],
      },
    ]);
    renderAt('line_1');

    await user.click(screen.getByRole('button', { name: 'Completed' }));
    await user.click(
      screen.getByRole('checkbox', { name: 'Select Ship the fix' }),
    );

    expect(screen.getByText('1 selected')).toBeInTheDocument();
    expect(palette).not.toHaveBeenCalled();
  });

  it('moves every task that was picked', async () => {
    const user = userEvent.setup();
    renderWithCommands();

    await user.click(
      screen.getByRole('checkbox', { name: 'Select Fix the queue' }),
    );
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'b' });

    expect(moved).toHaveBeenCalledWith({
      teamId: 'team_1',
      lineId: 'line_1',
      taskId: 'task_1',
      revision: 2,
      stationId: 'station_0',
      afterTaskId: null,
    });
  });

  it('puts the selection down once it has been acted on', async () => {
    const user = userEvent.setup();
    renderWithCommands();

    await user.click(
      screen.getByRole('checkbox', { name: 'Select Fix the queue' }),
    );
    fireEvent.keyDown(document.activeElement ?? document.body, { key: 'b' });

    expect(
      document.querySelector('[data-slot="selection-bar"]'),
    ).not.toBeInTheDocument();
  });

  it('lets the selection be dropped without moving anything', async () => {
    const user = userEvent.setup();
    renderAt('line_1');

    await user.click(
      screen.getByRole('checkbox', { name: 'Select Fix the queue' }),
    );
    await user.click(screen.getByRole('button', { name: 'Clear selection' }));

    expect(moved).not.toHaveBeenCalled();
    expect(
      document.querySelector('[data-slot="selection-bar"]'),
    ).not.toBeInTheDocument();
  });

  it('joins the backgrounds of tasks picked next to each other', async () => {
    const user = userEvent.setup();
    renderAt('line_1');

    await user.click(
      screen.getByRole('checkbox', { name: 'Select Fix the queue' }),
    );
    await user.click(
      screen.getByRole('checkbox', { name: 'Select Drain the backlog' }),
    );

    const rows = Array.from(
      document.querySelectorAll('[data-slot="task-row"]'),
    );
    const first = rows.at(0);
    const second = rows.at(1);

    expect(first?.className).toContain('rounded-b-none');
    expect(first?.className).not.toContain('rounded-t-none');
    expect(second?.className).toContain('rounded-t-none');
    expect(second?.className).not.toContain('rounded-b-none');
  });

  it('leaves a lone pick rounded on every corner', async () => {
    const user = userEvent.setup();
    renderAt('line_1');

    await user.click(
      screen.getByRole('checkbox', { name: 'Select Fix the queue' }),
    );

    const first = Array.from(
      document.querySelectorAll('[data-slot="task-row"]'),
    ).at(0);

    expect(first?.className).not.toContain('rounded-t-none');
    expect(first?.className).not.toContain('rounded-b-none');
  });

  it('hides the backlog until it is requested', () => {
    renderAt('line_1');

    expect(named()).toEqual([
      'Triage',
      'Spec',
      'Implementation',
      'Code Review',
    ]);
  });

  it('shows the backlog on its own when picked', async () => {
    const user = userEvent.setup();
    renderAt('line_1');

    await user.click(screen.getByRole('button', { name: 'Backlog' }));

    expect(named()).toEqual(['Backlog']);
    expect(screen.getByText('Groom the idea')).toBeInTheDocument();
  });

  it('hides what is completed until it is requested', () => {
    renderAt('line_1');

    expect(named()).not.toContain('Completed');
  });

  it('shows what is completed on its own when picked', async () => {
    const user = userEvent.setup();
    renderAt('line_1');

    await user.click(screen.getByRole('button', { name: 'Completed' }));

    expect(named()).toEqual(['Completed']);
  });

  it('opens on the view last looked at, however it is reached', () => {
    localStorage.setItem('spotlight.board-view.line_1', 'completed');
    renderAt('line_1');

    expect(named()).toEqual(['Completed']);
  });

  it('opens another line on its own view, not on the one last looked at elsewhere', async () => {
    const user = userEvent.setup();
    lined.mockReturnValue([line, { ...line, id: 'line_2', name: 'Review' }]);
    const { unmount } = renderAt('line_1');

    await user.click(screen.getByRole('button', { name: 'Backlog' }));
    unmount();
    renderAt('line_2');

    expect(named()).not.toContain('Backlog');
    expect(named()).toContain('Triage');
  });

  it('selects a task from its right-click menu', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={['/w/acme/team/team_1/lines/line_1']}>
        <WorkspaceContextMenu slug="acme" onOpenTab={vi.fn()}>
          <Routes>
            <Route
              path="/w/:slug/team/:teamId/lines/:lineId"
              element={<LineBoard />}
            />
          </Routes>
        </WorkspaceContextMenu>
      </MemoryRouter>,
    );

    fireEvent.contextMenu(screen.getByText('Fix the queue'), {
      clientX: 40,
      clientY: 60,
    });
    await user.click(await screen.findByRole('menuitem', { name: 'Select' }));

    expect(
      screen.getByRole('checkbox', { name: 'Select Fix the queue' }),
    ).toBeChecked();
    expect(
      document.querySelector('[data-slot="selection-bar"]'),
    ).toBeInTheDocument();
  });

  it('drops the selection when the view changes under it', async () => {
    const user = userEvent.setup();
    renderAt('line_1');

    await user.click(
      screen.getByRole('checkbox', { name: 'Select Fix the queue' }),
    );
    await user.click(screen.getByRole('button', { name: 'Backlog' }));

    expect(
      document.querySelector('[data-slot="selection-bar"]'),
    ).not.toBeInTheDocument();
  });

  it('says how many are picked inside a collapsed station', async () => {
    const user = userEvent.setup();
    renderAt('line_1');

    await user.click(
      screen.getByRole('checkbox', { name: 'Select Fix the queue' }),
    );
    await user.click(
      screen.getByRole('checkbox', { name: 'Select Drain the backlog' }),
    );
    await user.click(screen.getByRole('button', { name: 'Triage' }));

    const triage = htmlElement(sections().at(0));

    expect(within(triage).getByText(/2 selected/)).toBeInTheDocument();
  });

  it('keeps the count to itself while the station is open', async () => {
    const user = userEvent.setup();
    renderAt('line_1');

    await user.click(
      screen.getByRole('checkbox', { name: 'Select Fix the queue' }),
    );

    const triage = htmlElement(sections().at(0));

    expect(within(triage).queryByText(/1 selected/)).not.toBeInTheDocument();
  });

  it('keeps each task a list item, not a button around its own controls', () => {
    renderAt('line_1');

    const row = document.querySelector('[data-slot="task-row"]');

    expect(row?.tagName).toBe('LI');
    expect(row).not.toHaveAttribute('role');
    expect(row).not.toHaveAttribute('tabindex');
  });

  it('shows no landing mark until something is dragged', () => {
    renderAt('line_1');

    expect(
      document.querySelector('[data-slot="drop-indicator"]'),
    ).not.toBeInTheDocument();
  });

  describe('when each task was created', () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    it('says the day for a task from this year', () => {
      vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 11, 31) });

      renderAt('line_1');

      expect(screen.getByText('Aug 4')).toBeInTheDocument();
    });

    it('adds the year for a task from an earlier year', () => {
      vi.useFakeTimers({ toFake: ['Date'], now: new Date(2027, 0, 1) });

      renderAt('line_1');

      expect(screen.getByText('Aug 4, 2026')).toBeInTheDocument();
    });
  });

  it('opens a task in its own page', () => {
    renderAt('line_1');

    expect(screen.getByRole('link', { name: /Fix the queue/ })).toHaveAttribute(
      'href',
      '/w/acme/team/team_1/tasks/task_1',
    );
  });

  it('walks back to the team from the breadcrumbs', () => {
    renderAt('line_1');

    expect(screen.getByRole('link', { name: /Platform/ })).toHaveAttribute(
      'href',
      '/w/acme/team/team_1',
    );
  });

  it('opens a station from its title', () => {
    renderAt('line_1');

    expect(screen.getByRole('link', { name: 'Triage' })).toHaveAttribute(
      'href',
      '/w/acme/team/team_1/lines/line_1/stations/station_1',
    );
  });

  it('collapses from the chevron rather than the title, which navigates', async () => {
    const user = userEvent.setup();
    renderAt('line_1');

    await user.click(screen.getByRole('button', { name: 'Spec' }));

    expect(screen.getByRole('button', { name: 'Spec' })).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    expect(screen.getByRole('link', { name: 'Spec' })).toBeInTheDocument();
  });

  it('says so when there is no line at that address', () => {
    renderAt('line_missing');

    expect(sections()).toHaveLength(0);
    expect(
      screen.getByRole('heading', { name: 'Line not found' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open the team' })).toHaveAttribute(
      'href',
      '/w/acme/team/team_1',
    );
  });

  describe('keyboard', () => {
    const renderWithKeys = (state?: unknown) =>
      render(
        <CommandsProvider>
          <MemoryRouter
            initialEntries={[
              { pathname: '/w/acme/team/team_1/lines/line_1', state },
            ]}
          >
            <Routes>
              <Route
                path="/w/:slug/team/:teamId/lines/:lineId"
                element={<LineBoard />}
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

    it('opens a new task at the first station with C', async () => {
      renderWithKeys();

      press('c');

      expect(
        await screen.findByRole('heading', { name: /New task/ }),
      ).toHaveTextContent('Backlog');
    });

    it('opens a new task when it comes to the line to create one', async () => {
      renderWithKeys({ creating: 1 });

      expect(
        await screen.findByRole('heading', { name: /New task/ }),
      ).toHaveTextContent('Backlog');
    });

    it('moves through the tasks with J, picks one with X and moves it with B', () => {
      renderWithKeys();

      press('j');
      press('j');
      const focused = document.activeElement?.textContent ?? '';
      press('x');

      expect(
        screen.getByRole('checkbox', { name: `Select ${focused}` }),
      ).toBeChecked();

      press('b');

      expect(moved).toHaveBeenCalledWith(
        expect.objectContaining({
          taskId: tasks.find((task) => task.title === focused)?.id,
        }),
      );
    });

    it('drops the selection with Esc', () => {
      renderWithKeys();

      press('j');
      press('j');
      press('x');
      press('Escape');

      expect(
        document.querySelector('[data-slot="selection-bar"]'),
      ).not.toBeInTheDocument();
    });

    it('opens the assignee menu of the focused task with A', async () => {
      renderWithKeys();

      press('j');
      press('a');

      expect(
        await screen.findByRole('menuitem', { name: /No assignee/ }),
      ).toBeInTheDocument();
    });

    it('opens the assignee menu of the hovered task with A', async () => {
      renderWithKeys();

      press('j');
      const rows = document.querySelectorAll('[data-slot="task-row"]');
      const hovered = htmlElement(rows.item(rows.length - 1));
      fireEvent.pointerEnter(hovered);
      press('a');

      expect(
        await screen.findByRole('menuitem', { name: /No assignee/ }),
      ).toBeInTheDocument();
      expect(hovered.querySelector('[aria-haspopup="menu"]')).toHaveAttribute(
        'aria-expanded',
        'true',
      );
    });

    it('opens no assignee menu while no task has focus', () => {
      renderWithKeys();

      press('a');

      expect(
        screen.queryByRole('menuitem', { name: /No assignee/ }),
      ).not.toBeInTheDocument();
    });
  });
});
