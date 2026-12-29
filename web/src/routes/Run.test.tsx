import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { Mention } from '@/lib/mention';
import type { TeamRun } from '@/lib/run';
import { progressOfState } from '@/mocks/world/run-progress';
import { Run } from '@/routes/Run';
import { write } from '@/test/lexical';

const runs =
  vi.fn<() => { id: string; [key: string]: unknown }[] | undefined>();
const runsFailing = vi.fn<() => boolean>();
const refetchRuns = vi.fn();
const conversation = vi.fn<() => Record<string, unknown> | undefined>();
const conversationFailing = vi.fn<() => boolean>();
const refetchConversation = vi.fn();
const journal = vi.fn<(...args: unknown[]) => unknown>();
const journalFailing = vi.fn<() => boolean>();

vi.mock('@/hooks/api/useTaskFooterLoading', () => ({
  useTaskFooterLoading: () => false,
}));
vi.mock('@/hooks/api/useTeamRuns', () => ({
  teamRunKeys: { forTeam: () => ['runs'] },
  useTeamRun: (_teamId: string, runId: string) => ({
    data: runs()?.find((each) => each.id === runId),
    isPending: runs() === undefined,
    errorUpdateCount: runsFailing() ? 1 : 0,
    isFetching: false,
    refetch: refetchRuns,
  }),
}));

vi.mock('@/hooks/api/useRunNotes', () => ({
  runNotesKeys: { forRun: () => ['run-notes'] },
  useRunNotes: () => ({
    data: conversation(),
    isPending: conversation() === undefined,
    errorUpdateCount: conversationFailing() ? 1 : 0,
    isFetching: false,
    refetch: refetchConversation,
  }),
}));

vi.mock('@/hooks/api/useTaskJournal', () => ({
  useTaskJournal: () => ({
    data: journal(),
    isPending: journal() === undefined,
    errorUpdateCount: journalFailing() ? 1 : 0,
    demand: { runs: [], want: () => {} },
  }),
}));

vi.mock('@/hooks/api/useSession', () => ({
  useSession: () => ({
    data: { user: { id: 'user_1', name: 'Sam Rivera', image: null } },
  }),
}));

vi.mock('@/hooks/api/useWorkspace', () => ({
  useWorkspace: () => ({
    data: { teams: [{ id: 'team_1', name: 'Platform' }] },
  }),
}));

vi.mock('@/hooks/api/useRunStream', () => ({ useRunStream: () => undefined }));
vi.mock('@/hooks/api/useRunMemories', () => ({
  runMemoryKeys: { forRun: () => ['run-memories'] },
  useRunMemories: () => ({
    data: { briefed: [], omitted: [], recalled: [], proposed: [] },
    isPending: false,
    isFetching: false,
    errorUpdateCount: 0,
  }),
}));
vi.mock('@/hooks/api/useRunChangeStacks', () => ({
  changeStackKeys: { forRun: () => ['change-stacks'] },
  useRunChangeStacks: () => ({ data: undefined }),
}));

const taskRuns = vi.fn((): unknown[] | undefined => undefined);

vi.mock('@/hooks/api/useTaskRuns', () => ({
  taskRunKeys: { forTask: () => ['runs', 'task'] },
  useTaskRuns: () => ({ data: taskRuns() }),
}));

const taskStation = vi.fn((): Record<string, unknown> => ({}));

vi.mock('@/hooks/api/useTaskStation', () => ({
  useTaskStation: () => taskStation(),
}));

const resumption = vi.fn();

vi.mock('@/hooks/api/useHold', () => ({
  useResumeLine: () => ({ mutate: resumption, isPending: false }),
}));

const send = vi.fn();
const inFlight = vi.fn((): unknown[] => []);

const sendToTask = vi.fn();
const startRun = vi.fn();

const triedToStart = vi.fn(() => false);

vi.mock('@/hooks/api/useSendMessage', () => ({
  useSendMessage: () => ({ mutate: send, isPending: false }),
  useSendTaskMessage: () => ({ mutate: sendToTask, isPending: false }),
  useMessagesInFlight: () => inFlight(),
  useTriedToStartRun: () => triedToStart(),
}));

vi.mock('@/hooks/api/useStartTaskRun', () => ({
  useStartTaskRun: () => ({
    mutate: startRun,
    isPending: false,
    isSuccess: false,
    isError: false,
    data: undefined,
  }),
}));

const answer = vi.fn();

vi.mock('@/hooks/api/useAnswerInboxItem', () => ({
  useAnswerInboxItem: () => ({ mutate: answer, isPending: false }),
}));

const mentions = vi.fn((): readonly Mention[] => []);

vi.mock('@/hooks/useMentions', () => ({ useMentions: () => mentions() }));

const onTeam = vi.fn(() => true);

vi.mock('@/hooks/useOnTeam', () => ({ useOnTeam: () => onTeam() }));

const stop = vi.fn();

vi.mock('@/hooks/api/useStopRun', () => ({
  useStopRun: () => ({ mutate: stop }),
  useStopInFlight: () => false,
}));

vi.mock('@/hooks/api/useHarnesses', () => ({
  useHarnesses: () => ({ data: [] }),
}));

vi.mock('@/hooks/api/useRepositories', () => ({
  useRepositories: () => ({ data: [] }),
}));

const STATION = {
  id: 'station_3',
  name: 'Implementation',
  color: '#5c66d9',
  position: 2,
  count: 4,
};

const run = (
  over: { state?: TeamRun['state']; [key: string]: unknown } = {},
) => ({
  id: 'run_1',
  state: 'completed',
  progress: progressOfState(over.state ?? 'completed'),
  attempt: 1,
  exitCode: 0,
  startedAt: '2026-08-29T09:02:00.000Z',
  updatedAt: '2026-08-29T12:00:00.000Z',
  harness: 'claude-code',
  station: STATION,
  review: null,
  waitingForYou: over.state === 'suspended',
  yourMessage: over.state === 'suspended' ? 'answer' : 'message',
  stoppableByYou: true,
  taskId: 'task_1',
  taskTitle: 'Fix the queue',
  taskDescription: 'The retry queue is stuck.',
  ...over,
});

const conversationOf = (over: Record<string, unknown> = {}) => ({
  runId: 'run_1',
  taskId: 'task_1',
  title: 'Fix the queue',
  description: 'The retry queue is stuck.',
  attachments: [],
  station: STATION,
  createdAt: '2026-08-29T09:02:00.000Z',
  briefing: null,
  progress: null,
  folded: [],
  notes: [
    {
      position: 0,
      kind: 'asked',
      form: 'words',
      voice: 'station',
      tagged: [],
      station: 'Implementation',
      stationColor: '#5c66d9',
      stationPosition: 2,
      runId: 'run_1',
      body: 'Which queue should I drain?',
      attachments: [],
      at: '2026-08-29T12:00:00.000Z',
      author: null,
      coAuthors: [],
    },
  ],
  ...over,
});

const step = {
  kind: 'tool',
  text: 'queue-stats --all',
  status: 'completed',
  tool: 'execute',
  detail: null,
  ms: 1_000,
  startedAt: '2026-08-29T10:00:00.000Z',
  locations: [],
  input: null,
  output: null,
  change: null,
};

const renderRun = (client = new QueryClient()) =>
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/w/acme/team/team_1/runs/run_1']}>
        <Routes>
          <Route path="/w/:slug/team/:teamId/runs/:runId" element={<Run />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );

describe('Run', () => {
  beforeEach(() => {
    taskStation.mockReturnValue({});
    taskRuns.mockReturnValue([]);
    triedToStart.mockReturnValue(false);
    resumption.mockReset();
    send.mockReset();
    sendToTask.mockReset();
    startRun.mockReset();
    stop.mockReset();
    inFlight.mockReturnValue([]);
    runs.mockReturnValue([run()]);
    runsFailing.mockReturnValue(false);
    refetchRuns.mockReset();
    conversation.mockReturnValue(conversationOf());
    conversationFailing.mockReturnValue(false);
    refetchConversation.mockReset();
    journal.mockReturnValue([]);
    journalFailing.mockReturnValue(false);
  });

  describe('while it loads', () => {
    it('keeps the shape of the run rather than calling it gone', () => {
      runs.mockReturnValue(undefined);

      renderRun();

      expect(
        screen.getByRole('status', { name: 'Loading run' }),
      ).toBeInTheDocument();
      expect(screen.queryByText(/no such run/)).not.toBeInTheDocument();
    });

    it('waits for the conversation, so the footer does not change under the reader', () => {
      conversation.mockReturnValue(undefined);

      renderRun();

      expect(
        screen.getByRole('status', { name: 'Loading run' }),
      ).toBeInTheDocument();
    });

    it('waits for the work too, so it does not open up beneath the reader', () => {
      journal.mockReturnValue(undefined);

      renderRun();

      expect(
        screen.getByRole('status', { name: 'Loading run' }),
      ).toBeInTheDocument();
      expect(
        screen.queryByText('Which queue should I drain?'),
      ).not.toBeInTheDocument();
    });
  });

  describe('when it could not be loaded', () => {
    it('says so beneath a bar of its own, rather than calling the run gone', () => {
      runs.mockReturnValue(undefined);
      runsFailing.mockReturnValue(true);

      const { container } = renderRun();

      expect(container.querySelector('header')).toBeInTheDocument();
      expect(screen.getByRole('alert')).toHaveTextContent(
        'Couldn’t load the run.',
      );
      expect(screen.queryByRole('status')).not.toBeInTheDocument();
      expect(screen.queryByText(/no such run/)).not.toBeInTheDocument();
    });

    it('tries the runs again on request', async () => {
      runs.mockReturnValue(undefined);
      runsFailing.mockReturnValue(true);

      renderRun();

      await userEvent.click(screen.getByRole('button', { name: 'Try again' }));

      expect(refetchRuns).toHaveBeenCalledTimes(1);
    });

    it('tries the conversation again when only that is missing', async () => {
      conversation.mockReturnValue(undefined);
      conversationFailing.mockReturnValue(true);

      renderRun();

      expect(screen.getByRole('alert')).toHaveTextContent(
        'Couldn’t load the run.',
      );

      await userEvent.click(screen.getByRole('button', { name: 'Try again' }));

      expect(refetchConversation).toHaveBeenCalledTimes(1);
      expect(refetchRuns).not.toHaveBeenCalled();
    });

    it('still shows the conversation when only the work is missing', () => {
      journal.mockReturnValue(undefined);
      journalFailing.mockReturnValue(true);

      renderRun();

      expect(
        screen.getByText('Which queue should I drain?'),
      ).toBeInTheDocument();
      expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    });

    it('does not call a run empty when only its work is missing', () => {
      conversation.mockReturnValue(conversationOf({ notes: [] }));
      journal.mockReturnValue(undefined);
      journalFailing.mockReturnValue(true);

      renderRun();

      expect(
        screen.queryByText(/before the agent started/),
      ).not.toBeInTheDocument();
    });
  });

  it('says there is no such run under a heading, with a way back', () => {
    runs.mockReturnValue([run({ id: 'run_2' })]);

    renderRun();

    expect(
      screen.getByRole('heading', { name: 'Run not found' }),
    ).toBeInTheDocument();
    expect(
      screen.getByText('Run not found for this team.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open the runs' })).toHaveAttribute(
      'href',
      expect.stringMatching(/\/runs$/),
    );
  });

  it('shows the note of the station', () => {
    renderRun();

    expect(screen.getByText('Which queue should I drain?')).toBeInTheDocument();
    expect(
      screen.getByRole('textbox', { name: 'Message Implementation' }),
    ).toBeInTheDocument();
  });

  it('ends a finished run with a way to copy the whole conversation', () => {
    renderRun();

    expect(
      within(screen.getByRole('toolbar', { name: 'Run actions' })).getByRole(
        'button',
        { name: 'Copy the conversation' },
      ),
    ).toBeInTheDocument();
  });

  it('says how long ago the conversation last moved, beside its actions', () => {
    renderRun();

    expect(
      within(screen.getByRole('toolbar', { name: 'Run actions' })).getByText(
        /ago|just now|[A-Z][a-z]{2} \d/,
      ),
    ).toBeInTheDocument();
  });

  describe('once the station has run the task again', () => {
    const note = (position: number, over: Record<string, unknown>) => ({
      position,
      kind: 'message',
      form: 'words',
      voice: 'station',
      tagged: [],
      station: 'Implementation',
      stationColor: '#5c66d9',
      stationPosition: 2,
      runId: 'run_1',
      body: '',
      attachments: [],
      at: '2026-08-29T12:00:00.000Z',
      author: null,
      coAuthors: [],
      ...over,
    });

    beforeEach(() => {
      conversation.mockReturnValue(
        conversationOf({
          progress: 'in-progress',
          notes: [
            note(0, { body: 'The tests failed.' }),
            note(1, {
              voice: 'person',
              tagged: [],
              runId: null,
              body: 'try again',
              author: { id: 'user_1', name: 'Sam', image: null },
              coAuthors: [],
            }),
            note(2, { runId: 'run_2', body: 'The tests failed again.' }),
          ],
        }),
      );
    });

    it('shows the messages of the later runs at the station', () => {
      renderRun();

      expect(screen.getByText('try again')).toBeInTheDocument();
      expect(screen.getByText('The tests failed again.')).toBeInTheDocument();
    });

    const later = (latestRun: Record<string, unknown>) => {
      runs.mockReturnValue([run({ state: 'failed', exitCode: -1 })]);
      conversation.mockReturnValue({
        ...conversation(),
        latestRun: {
          id: 'run_2',
          progress: null,
          stoppableByYou: true,
          ...latestRun,
        },
      });
    };

    it('stops the later run while it works', async () => {
      later({ state: 'claimed', progress: 'in-progress' });

      renderRun();
      await userEvent.click(screen.getByRole('button', { name: 'Stop' }));

      expect(stop).toHaveBeenCalledWith({ teamId: 'team_1', runId: 'run_2' });
    });

    it('keeps the work of a run that is stopping, without saying it is working', async () => {
      later({ state: 'claimed', progress: 'stopping' });
      journal.mockReturnValue([
        {
          runId: 'run_2',
          attempt: 1,
          steps: [step],
          spans: [],
          marks: {
            startedAt: '2026-08-29T12:05:00.000Z',
            agentStoppedAt: null,
          },
        },
      ]);

      renderRun();
      for (const worked of screen.getAllByRole('button', {
        name: 'Worked 1 step',
      })) {
        await userEvent.click(worked);
      }

      expect(screen.getAllByText('queue-stats --all').length).toBeGreaterThan(
        0,
      );
      expect(screen.queryByText(/is working/)).not.toBeInTheDocument();
      expect(screen.getByText('Stopping…')).toBeInTheDocument();
    });

    it('says the run is finishing once the agent has stopped', () => {
      later({ state: 'claimed', progress: 'stopping' });
      journal.mockReturnValue([
        {
          runId: 'run_2',
          attempt: 1,
          steps: [step],
          spans: [],
          marks: {
            startedAt: '2026-08-29T12:05:00.000Z',
            agentStoppedAt: '2026-08-29T12:06:00.000Z',
          },
        },
      ]);

      renderRun();

      expect(
        screen.getByText('Agent stopped. Finishing the run…'),
      ).toBeInTheDocument();
    });

    it('no longer offers to stop the later run once it is stopping', () => {
      later({ state: 'claimed', progress: 'stopping' });

      renderRun();

      expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull();
    });

    it('sends a message to the later run', async () => {
      later({ state: 'failed' });

      renderRun();
      await write(
        screen.getByRole('textbox', { name: 'Message Implementation' }),
        'try again',
      );
      await userEvent.click(screen.getByRole('button', { name: 'Send' }));

      expect(send).toHaveBeenCalledWith(
        expect.objectContaining({ runId: 'run_2', body: 'try again' }),
        expect.objectContaining({ onError: expect.any(Function) as unknown }),
      );
    });

    it('clears the box on press, before the server answers', async () => {
      later({ state: 'failed' });

      renderRun();
      const box = screen.getByRole('textbox', {
        name: 'Message Implementation',
      });
      await write(box, 'try again');
      await userEvent.click(screen.getByRole('button', { name: 'Send' }));

      expect(box).toHaveTextContent('');
    });

    it('puts the text back when the server refuses the message', async () => {
      later({ state: 'failed' });
      send.mockImplementation(
        (_message: unknown, options: { onError: (error: unknown) => void }) =>
          options.onError(new Error('refused')),
      );

      renderRun();
      const box = screen.getByRole('textbox', {
        name: 'Message Implementation',
      });
      await write(box, 'try again');
      await userEvent.click(screen.getByRole('button', { name: 'Send' }));

      await waitFor(() => expect(box).toHaveTextContent('try again'));
    });

    it('shows a message on its way before the server has it', () => {
      inFlight.mockReturnValue([
        {
          teamId: 'team_1',
          runId: 'run_1',
          body: 'and once more',
          attachments: [],
          files: [],
          sentAt: Date.parse('2026-08-29T12:10:00.000Z'),
        },
      ]);

      renderRun();

      expect(screen.getByText('and once more')).toBeInTheDocument();
    });

    it('ends the opened run with its actions before the later messages', () => {
      renderRun();

      const actions = screen.getByRole('toolbar', { name: 'Run actions' });

      expect(
        actions.compareDocumentPosition(screen.getByText('try again')) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    });
  });

  it('keeps the run actions back until the run has finished', () => {
    runs.mockReturnValue([run({ state: 'claimed' })]);

    renderRun();

    expect(screen.queryByRole('toolbar', { name: 'Run actions' })).toBeNull();
  });

  it('leaves the config and the spend to the traces', () => {
    conversation.mockReturnValue(
      conversationOf({
        spend: {
          cost: 1.8742,
          currency: 'USD',
          inputTokens: 3_120,
          outputTokens: 18_840,
          cacheReadTokens: 2_412_300,
          cacheWriteTokens: 61_400,
        },
      }),
    );

    renderRun();

    expect(
      document.querySelector('[data-slot="run-config"]'),
    ).not.toBeInTheDocument();
    expect(
      document.querySelector('[data-slot="run-spend"]'),
    ).not.toBeInTheDocument();
  });

  it('opens with what was written for the task, not the whole prompt', () => {
    conversation.mockReturnValue(
      conversationOf({ briefing: 'You are the Implementation station…' }),
    );

    renderRun();

    expect(
      screen.getByRole('heading', { name: 'Fix the queue' }),
    ).toBeInTheDocument();
    expect(screen.getByText('The retry queue is stuck.')).toBeInTheDocument();
    expect(
      screen.queryByText('You are the Implementation station…'),
    ).not.toBeInTheDocument();
  });

  describe('when nothing was done', () => {
    it('says the run failed before the agent started, and leads to the task', () => {
      runs.mockReturnValue([run({ state: 'failed' })]);
      conversation.mockReturnValue(conversationOf({ notes: [] }));

      renderRun();

      expect(
        screen.getByText('The run failed before the agent started.'),
      ).toBeInTheDocument();
      expect(
        screen.getByRole('link', { name: 'Open the task' }),
      ).toHaveAttribute('href', '/w/acme/team/team_1/tasks/task_1');
    });

    it('says nothing is queued once a stop for the queued run is on its way', () => {
      runs.mockReturnValue([run({ state: 'queued' })]);
      conversation.mockReturnValue(
        conversationOf({
          notes: [],
          latestRun: { id: 'run_1', state: 'queued', progress: 'stopping' },
        }),
      );

      renderRun();

      expect(screen.queryByText(/Queued\./)).not.toBeInTheDocument();
    });

    it('keeps a claimed run that is stopping under way, neither ended nor empty', () => {
      runs.mockReturnValue([run({ state: 'claimed', progress: 'stopping' })]);
      conversation.mockReturnValue(
        conversationOf({
          notes: [],
          progress: null,
          latestRun: {
            id: 'run_1',
            state: 'claimed',
            progress: 'stopping',
          },
        }),
      );

      renderRun();

      expect(
        screen.queryByText(/ended before the agent started/),
      ).not.toBeInTheDocument();
      expect(screen.queryByRole('toolbar', { name: 'Run actions' })).toBeNull();
    });

    it('shows no closing actions while a suspended run’s handed-over turn is still in progress', () => {
      runs.mockReturnValue([
        run({ state: 'suspended', progress: 'in-progress' }),
      ]);
      conversation.mockReturnValue(
        conversationOf({
          notes: [],
          progress: 'in-progress',
          latestRun: {
            id: 'run_1',
            state: 'suspended',
            progress: 'in-progress',
          },
        }),
      );

      renderRun();

      expect(screen.queryByRole('toolbar', { name: 'Run actions' })).toBeNull();
    });

    it('says the run is queued, not working, while it is still to start', () => {
      runs.mockReturnValue([run({ state: 'queued' })]);
      conversation.mockReturnValue(
        conversationOf({ notes: [], progress: 'queued' }),
      );

      renderRun();

      expect(
        screen.getByText('Implementation is waiting for an available runner.'),
      ).toBeInTheDocument();
      expect(screen.queryByText(/is working/)).not.toBeInTheDocument();
      expect(
        screen.queryByText(/before the agent started/),
      ).not.toBeInTheDocument();
    });

    it('says why a queued run waits, and since when', () => {
      runs.mockReturnValue([
        run({
          state: 'queued',
          ranOn: { kind: 'pool', key: 'burst', platform: false },
          waiting: {
            reason: 'no-pool-has-room',
            since: new Date(Date.now() - 5 * 60_000).toISOString(),
          },
        }),
      ]);
      conversation.mockReturnValue(
        conversationOf({ notes: [], progress: 'queued' }),
      );

      renderRun();

      const waits = screen.getByRole('status', { name: 'Why the run waits' });
      expect(waits).toHaveTextContent(
        'Queued. All compatible pools are busy or waiting for the image. This run will start when a pool is ready. (5m ago)',
      );
    });

    it('says nothing of the kind once the run has done something', async () => {
      conversation.mockReturnValue(conversationOf({ notes: [] }));
      journal.mockReturnValue([
        { runId: 'run_1', attempt: 1, steps: [step], spans: [] },
      ]);

      renderRun();
      await userEvent.click(
        screen.getByRole('button', { name: /^Work(ed|ing) 1 step/ }),
      );

      expect(screen.getByText('queue-stats --all')).toBeInTheDocument();
      expect(
        screen.queryByText(/before the agent started/),
      ).not.toBeInTheDocument();
    });
  });

  describe('once the station it worked at is deleted', () => {
    const done = [{ runId: 'run_1', attempt: 1, steps: [step], spans: [] }];

    it('still shows what the agent did, also when the run left no note', async () => {
      runs.mockReturnValue([run({ station: null })]);
      conversation.mockReturnValue(
        conversationOf({ station: null, notes: [] }),
      );
      journal.mockReturnValue(done);

      renderRun();
      await userEvent.click(
        screen.getByRole('button', { name: /^Worked 1 step/ }),
      );

      expect(screen.getByText('queue-stats --all')).toBeInTheDocument();
    });

    it('still shows what the agent does while the run is under way', async () => {
      runs.mockReturnValue([
        run({ station: null, state: 'claimed', progress: 'in-progress' }),
      ]);
      conversation.mockReturnValue(
        conversationOf({
          station: null,
          notes: [],
          progress: 'in-progress',
          latestRun: {
            id: 'run_1',
            state: 'claimed',
            progress: 'in-progress',
          },
        }),
      );
      journal.mockReturnValue(done);

      renderRun();
      await userEvent.click(
        screen.getByRole('button', { name: /^Working 1 step/ }),
      );

      expect(screen.getByText('queue-stats --all')).toBeInTheDocument();
      expect(screen.getByText('The agent is working…')).toBeInTheDocument();
    });
  });

  describe('once the task is idle at the station', () => {
    const idle = {
      station: { id: 'station_3', harness: 'claude-code', kind: 'work' },
      task: {
        id: 'task_1',
        progress: null,
        awaitingReview: null,
        finished: true,
      },
    };

    it('offers to send the finished work back to the station, where the server says a message reopens it', () => {
      taskStation.mockReturnValue(idle);
      runs.mockReturnValue([run({ yourMessage: 'reopens' })]);

      renderRun();

      expect(
        screen.getByRole('textbox', {
          name: 'Send back to Implementation',
        }),
      ).toHaveAttribute('aria-placeholder', 'Describe what needs to change…');
    });

    const left = {
      ...idle,
      station: { ...idle.station, id: 'station_4', name: 'Review' },
    };

    it('disables the text bar and names the station the task moved to', () => {
      taskStation.mockReturnValue(left);
      conversation.mockReturnValue({
        ...conversation(),
        latestRun: {
          id: 'run_2',
          progress: null,
          state: 'queued',
          yourMessage: 'moved-on',
        },
      });

      renderRun();

      expect(
        screen.getByText('This task moved to Review. Replies are closed here.'),
      ).toBeInTheDocument();
      expect(
        screen.getByRole('textbox', { name: 'Message Implementation' }),
      ).toHaveAttribute('aria-disabled', 'true');
    });

    it('says nothing about the station the task moved to until its runs load', () => {
      taskStation.mockReturnValue(left);
      runs.mockReturnValue([run({ yourMessage: 'moved-on' })]);
      taskRuns.mockReturnValue(undefined);

      renderRun();

      expect(screen.queryByText(/Replies are closed here./)).toBeNull();
      expect(
        screen.queryByRole('textbox', { name: 'Message Implementation' }),
      ).toBeNull();
      expect(
        screen.queryByRole('textbox', { name: 'Send back to Review' }),
      ).toBeNull();
    });

    it('gives the text bar to the station the task is at, once a run started there', async () => {
      taskStation.mockReturnValue(left);
      runs.mockReturnValue([run({ yourMessage: 'moved-on' })]);
      taskRuns.mockReturnValue([
        run({
          id: 'run_2',
          station: { ...STATION, id: 'station_4', name: 'Review' },
          yourMessage: 'reopens',
        }),
      ]);

      renderRun();
      await write(
        screen.getByRole('textbox', { name: 'Send back to Review' }),
        'check the replay too',
      );
      await userEvent.click(screen.getByRole('button', { name: 'Send' }));

      expect(screen.queryByText(/Replies are closed here\./)).toBeNull();
      expect(send).toHaveBeenCalledWith(
        expect.objectContaining({
          runId: 'run_2',
          body: 'check the replay too',
        }),
        expect.objectContaining({ onError: expect.any(Function) as unknown }),
      );
    });

    it('closes the text bar of the station the task is at while its run waits for another person', () => {
      taskStation.mockReturnValue(left);
      runs.mockReturnValue([run({ yourMessage: 'moved-on' })]);
      taskRuns.mockReturnValue([
        run({
          id: 'run_2',
          state: 'suspended',
          review: { state: 'pending', conversationId: 'task_1:0' },
          waitingForYou: false,
          yourMessage: 'awaits-another',
          station: { ...STATION, id: 'station_4', name: 'Review' },
        }),
      ]);

      renderRun();

      expect(
        screen.getByText('Waiting for the team to reply.'),
      ).toBeInTheDocument();
      expect(
        screen.getByRole('textbox', { name: 'Message Review' }),
      ).toHaveAttribute('aria-disabled', 'true');
    });

    describe('where the agent of the station did not start', () => {
      const stuck = {
        ...left,
        task: {
          ...idle.task,
          finished: false,
          runNotStarted: { harness: 'gemini-cli' },
        },
      };

      it('says which agent did not start, and tries it again on request', async () => {
        taskStation.mockReturnValue(stuck);

        renderRun();
        await userEvent.click(
          screen.getByRole('button', { name: 'Try again' }),
        );

        expect(
          screen.getByRole('status', { name: 'The run did not start' }),
        ).toHaveTextContent(
          'Couldn’t start gemini-cli at Review. Change the station’s agent and try again.',
        );
        expect(startRun).toHaveBeenCalledWith({
          teamId: 'team_1',
          taskId: 'task_1',
        });
        expect(screen.queryByText(/Replies are closed here\./)).toBeNull();
      });

      it('closes the text bar with the reason the task gives for a message from you', () => {
        taskStation.mockReturnValue({
          ...stuck,
          task: { ...stuck.task, yourMessage: 'not-on-team' },
        });

        renderRun();

        expect(
          screen.getByText(
            'Only team members can send messages here. Sending a message puts the task on hold and assigns it to you.',
          ),
        ).toBeInTheDocument();
        expect(
          screen.getByRole('textbox', { name: 'Message Review' }),
        ).toHaveAttribute('aria-disabled', 'true');
      });

      it('sends a message to the task, which tries the agent again', async () => {
        taskStation.mockReturnValue(stuck);

        renderRun();
        await write(
          screen.getByRole('textbox', { name: 'Message Review' }),
          'use the new image',
        );
        await userEvent.click(screen.getByRole('button', { name: 'Send' }));

        expect(sendToTask).toHaveBeenCalledWith(
          expect.objectContaining({
            teamId: 'team_1',
            taskId: 'task_1',
            stationId: stuck.station.id,
            body: 'use the new image',
          }),
          expect.objectContaining({ onError: expect.any(Function) as unknown }),
        );
        expect(send).not.toHaveBeenCalled();
      });

      it('says the agent still does not start after a message or Try again', () => {
        taskStation.mockReturnValue(stuck);
        triedToStart.mockReturnValue(true);

        renderRun();

        expect(
          screen.getByRole('status', { name: 'The run did not start' }),
        ).toHaveTextContent('Still can’t start gemini-cli at Review.');
      });
    });

    it('only says something to the station while a run still works the task', () => {
      taskStation.mockReturnValue({
        ...idle,
        task: { ...idle.task, progress: 'in-progress' },
      });

      renderRun();

      expect(
        screen.getByRole('textbox', {
          name: 'Message Implementation',
        }),
      ).toBeInTheDocument();
    });
  });

  describe('on hold', () => {
    const working = {
      station: {
        id: 'station_3',
        name: 'Implementation',
        harness: 'claude-code',
        kind: 'work',
        passesTo: [],
      },
      task: { id: 'task_1', progress: null, hold: null, finished: false },
    };
    const mine = (over: Record<string, unknown> = {}) => ({
      ...working,
      line: {
        stations: [
          working.station,
          { id: 'station_done', name: 'Completed', kind: 'completed' },
        ],
      },
      task: {
        ...working.task,
        hold: {
          by: { id: 'user_1', name: 'Sam Rivera', image: null },
          startedAt: '2026-08-29T09:00:00.000Z',
          runId: 'run_1',
          heldMoveTo: null,
          chatId: null,
          viewerDrives: true,
          viewerEnds: true,
        },
        ...over,
      },
    });

    it('says a message puts the task on hold', () => {
      taskStation.mockReturnValue(working);
      runs.mockReturnValue([run({ yourMessage: 'holds' })]);

      renderRun();

      expect(
        screen.getByRole('textbox', { name: 'Message Implementation' }),
      ).toHaveAttribute(
        'aria-placeholder',
        'Your message puts the task on hold…',
      );
    });

    it('asks for the next turn, not an answer, while the task is on hold', () => {
      taskStation.mockReturnValue(mine());
      runs.mockReturnValue([
        run({ state: 'suspended', yourMessage: 'answer' }),
      ]);

      renderRun();

      expect(
        screen.getByRole('textbox', { name: 'Message Implementation' }),
      ).toHaveAttribute('aria-placeholder', 'Tell the agent what to do next…');
    });

    it('resumes the line at its station', async () => {
      const user = userEvent.setup();
      taskStation.mockReturnValue(mine());

      renderRun();
      await user.click(screen.getByRole('button', { name: 'Resume' }));
      const dialog = await screen.findByRole('dialog', {
        name: 'Resume the line',
      });
      await user.click(within(dialog).getByRole('button', { name: 'Resume' }));

      expect(resumption).toHaveBeenCalledWith(
        {
          teamId: 'team_1',
          taskId: 'task_1',
          next: 'continue',
          verdict: 'not-right',
        },
        expect.anything(),
      );
    });

    it('resumes the line with the reason the person picks', async () => {
      const user = userEvent.setup();
      taskStation.mockReturnValue(mine());

      renderRun();
      await user.click(screen.getByRole('button', { name: 'Resume' }));
      const dialog = await screen.findByRole('dialog', {
        name: 'Resume the line',
      });
      await user.click(within(dialog).getByRole('button', { name: 'Change' }));
      await user.click(
        within(dialog).getByRole('radio', { name: /I want to try something/ }),
      );
      await user.click(within(dialog).getByRole('button', { name: 'Resume' }));

      expect(resumption).toHaveBeenCalledWith(
        {
          teamId: 'team_1',
          taskId: 'task_1',
          next: 'continue',
          verdict: 'exploring',
        },
        expect.anything(),
      );
    });

    it('moves the task on to the next station by default', async () => {
      const user = userEvent.setup();
      const theirs = mine();
      const implementation = {
        ...working.station,
        position: 2,
        passesTo: ['station_spec', 'station_review'],
      };
      taskStation.mockReturnValue({
        ...theirs,
        station: implementation,
        line: {
          stations: [
            {
              id: 'station_spec',
              name: 'Spec',
              harness: 'claude-code',
              kind: 'work',
              position: 1,
            },
            implementation,
            {
              id: 'station_review',
              name: 'Code Review',
              harness: 'claude-code',
              kind: 'work',
              position: 3,
            },
          ],
        },
      });

      renderRun();
      await user.click(screen.getByRole('button', { name: 'Resume' }));
      const dialog = await screen.findByRole('dialog');
      await user.click(
        within(dialog).getByRole('radio', { name: /^Move to next station/ }),
      );

      expect(
        within(dialog).getByRole('radio', { name: 'Code Review' }),
      ).toBeChecked();

      await user.click(
        within(dialog).getByRole('button', { name: 'Move to next station' }),
      );

      expect(resumption).toHaveBeenCalledWith(
        expect.objectContaining({
          next: 'move-on',
          stationId: 'station_review',
        }),
        expect.anything(),
      );
    });

    it('says an event asked to finish the task while it was on hold', async () => {
      const user = userEvent.setup();
      const theirs = mine();
      taskStation.mockReturnValue({
        ...theirs,
        task: {
          ...theirs.task,
          hold: { ...theirs.task.hold, heldMoveTo: 'station_done' },
        },
      });

      renderRun();
      await user.click(screen.getByRole('button', { name: 'Resume' }));
      const dialog = await screen.findByRole('dialog');

      expect(
        within(dialog).getByText(
          'A request to complete this task arrived while it was on hold. The task moves to Completed without pushing your commits.',
        ),
      ).toBeInTheDocument();
      expect(
        within(dialog).getByRole('radio', { name: /^Resume the line/ }),
      ).toBeInTheDocument();
    });

    it('waits for a turn in progress before it resumes the line', async () => {
      const user = userEvent.setup();
      taskStation.mockReturnValue(mine({ progress: 'in-progress' }));

      renderRun();
      await user.click(screen.getByRole('button', { name: 'Resume' }));
      const dialog = await screen.findByRole('dialog');

      expect(
        within(dialog).getByText(
          'Wait for the current turn to finish before resuming the line.',
        ),
      ).toBeInTheDocument();
      expect(
        within(dialog).getByRole('button', { name: 'Resume' }),
      ).toBeDisabled();
      expect(
        within(dialog).getByRole('button', { name: 'Stop the turn' }),
      ).toBeInTheDocument();
    });

    it('lets a teammate resume the line and send the next turn', () => {
      const theirs = mine();
      taskStation.mockReturnValue({
        ...theirs,
        task: {
          ...theirs.task,
          hold: {
            ...theirs.task.hold,
            by: { id: 'user_2', name: 'Maya Chen', image: null },
          },
        },
      });
      runs.mockReturnValue([run({ yourMessage: 'drives' })]);

      renderRun();

      expect(
        screen.getByRole('button', { name: 'Resume' }),
      ).toBeInTheDocument();
      expect(
        screen.getByRole('textbox', { name: 'Message Implementation' }),
      ).toHaveAttribute('aria-placeholder', 'Tell the agent what to do next…');
    });

    it('tells a person who only sees the team that they cannot send turns', () => {
      const theirs = mine();
      taskStation.mockReturnValue({
        ...theirs,
        task: {
          ...theirs.task,
          hold: {
            ...theirs.task.hold,
            by: { id: 'user_2', name: 'Maya Chen', image: null },
            viewerDrives: false,
            viewerEnds: false,
          },
        },
      });
      runs.mockReturnValue([run({ yourMessage: 'not-acting' })]);

      renderRun();

      expect(screen.queryByRole('button', { name: 'Resume' })).toBeNull();
      expect(
        screen.getByText(
          'You have view-only access to this team’s tasks and can’t send messages.',
        ),
      ).toBeInTheDocument();
    });

    it('tells a teammate that the agent chat reads their message once the task is handed to the line', () => {
      taskStation.mockReturnValue({
        ...working,
        task: {
          ...working.task,
          hold: {
            by: { id: 'user_2', name: 'Maya Chen', image: null },
            startedAt: '2026-08-29T09:00:00.000Z',
            runId: null,
            heldMoveTo: null,
            chatId: 'chat_1',
            viewerDrives: false,
            viewerEnds: false,
          },
        },
      });
      runs.mockReturnValue([run({ yourMessage: 'waits-for-chat' })]);

      renderRun();

      expect(
        screen.getByRole('textbox', { name: 'Message Implementation' }),
      ).toHaveAttribute(
        'aria-placeholder',
        'Send a message to the agent chat holding this task…',
      );
    });

    it('asks the person who holds the task for the next turn', () => {
      taskStation.mockReturnValue(mine());
      runs.mockReturnValue([run({ yourMessage: 'drives' })]);

      renderRun();

      expect(
        screen.getByRole('textbox', { name: 'Message Implementation' }),
      ).toHaveAttribute('aria-placeholder', 'Tell the agent what to do next…');
    });
  });

  describe('while it waits on a person', () => {
    const PENDING = { state: 'pending', conversationId: 'task_1:0' };

    it('says it is waiting for you where it was suspended, and leads to where to answer', () => {
      runs.mockReturnValue([run({ state: 'suspended', review: PENDING })]);

      const { container } = renderRun();

      expect(
        container.querySelector('[data-slot="run-waiting"]'),
      ).toHaveTextContent('Waiting for you');
      expect(
        screen.getByRole('link', { name: 'Answer in the inbox' }),
      ).toHaveAttribute('href', '/w/acme/inbox/task_1%3A0?run=run_1');
    });

    it('says nothing is waiting for you while the answer is someone else’s to give', () => {
      runs.mockReturnValue([
        run({
          state: 'suspended',
          review: PENDING,
          waitingForYou: false,
          yourMessage: 'awaits-another',
        }),
      ]);

      const { container } = renderRun();

      expect(
        container.querySelector('[data-slot="run-waiting"]'),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByRole('textbox', { name: 'Answer Implementation' }),
      ).not.toBeInTheDocument();
      expect(
        screen.getByText('Waiting for the team to reply.'),
      ).toBeInTheDocument();
    });

    it('lets the others on the team ask an agent, and nothing else', async () => {
      mentions.mockReturnValue([
        {
          kind: 'agent',
          id: 'juno',
          name: 'Juno',
          look: { shape: 'flower', color: '#F19D3A' },
        },
      ]);
      taskStation.mockReturnValue({
        station: { id: 'station_3', harness: 'claude-code', kind: 'work' },
        task: { id: 'task_1', assignee: { id: 'user_2', name: 'Ana Test' } },
      });
      runs.mockReturnValue([
        run({
          state: 'suspended',
          review: PENDING,
          waitingForYou: false,
          yourMessage: 'awaits-another',
        }),
      ]);

      renderRun();
      const input = screen.getByRole('textbox', {
        name: 'Message Implementation',
      });

      expect(
        screen.getByText(
          'Waiting for Ana Test to reply. Tag an agent to ask it.',
        ),
      ).toBeInTheDocument();

      await write(input, 'What is this about?');

      expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
      expect(screen.getByText('Tag an agent first.')).toBeInTheDocument();

      await write(input, ' @Juno');
      await userEvent.click(screen.getByRole('button', { name: 'Send' }));

      expect(send).toHaveBeenCalledWith(
        expect.objectContaining({ runId: 'run_1' }),
        expect.anything(),
      );
    });

    it('offers no message to an admin who is not on the team', () => {
      onTeam.mockReturnValueOnce(false);
      mentions.mockReturnValue([
        {
          kind: 'agent',
          id: 'juno',
          name: 'Juno',
          look: { shape: 'flower', color: '#F19D3A' },
        },
      ]);
      runs.mockReturnValue([
        run({
          state: 'suspended',
          review: PENDING,
          waitingForYou: false,
          yourMessage: 'awaits-another',
        }),
      ]);

      renderRun();

      expect(
        screen.getByRole('textbox', { name: 'Message Implementation' }),
      ).toHaveAttribute('aria-disabled', 'true');
      mentions.mockReturnValue([]);
    });

    it('says why a person who does not act on the team cannot message the run', () => {
      runs.mockReturnValue([
        run({
          state: 'suspended',
          review: PENDING,
          waitingForYou: false,
          yourMessage: 'not-acting',
        }),
      ]);

      renderRun();

      expect(
        screen.getByText(
          'You have view-only access to this team’s tasks and can’t send messages.',
        ),
      ).toBeInTheDocument();
    });

    it('says why an admin off the team cannot send a message that would put the task on hold', () => {
      runs.mockReturnValue([run({ yourMessage: 'not-on-team' })]);

      renderRun();

      expect(
        screen.getByText(
          'Only team members can send messages here. Sending a message puts the task on hold and assigns it to you.',
        ),
      ).toBeInTheDocument();
    });

    it('offers an admin off the team Stop beside the closed text bar, as the server lets them stop the run', async () => {
      runs.mockReturnValue([
        run({ state: 'claimed', yourMessage: 'not-on-team' }),
      ]);

      renderRun();
      await userEvent.click(screen.getByRole('button', { name: 'Stop' }));

      expect(stop).toHaveBeenCalledWith({ teamId: 'team_1', runId: 'run_1' });
    });

    it('offers no Stop where the server does not let the person stop the run', () => {
      runs.mockReturnValue([
        run({
          state: 'claimed',
          yourMessage: 'not-acting',
          stoppableByYou: false,
        }),
      ]);

      renderRun();

      expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull();
    });

    it('does not claim the agent is working, nor offer to stop it', () => {
      runs.mockReturnValue([run({ state: 'suspended', review: PENDING })]);

      renderRun();

      expect(
        screen.queryByText('Implementation is working…'),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: 'Stop' }),
      ).not.toBeInTheDocument();
    });

    it('offers to reply right here, so the run carries on', () => {
      runs.mockReturnValue([run({ state: 'suspended', review: PENDING })]);

      renderRun();

      expect(
        screen.getByRole('textbox', { name: 'Answer Implementation' }),
      ).toHaveAttribute('aria-placeholder', 'Reply to continue the run…');
    });

    it('lets an approval be decided right here, through its inbox conversation', async () => {
      runs.mockReturnValue([
        run({
          state: 'suspended',
          review: PENDING,
          yourMessage: 'message',
        }),
      ]);
      const approval = conversationOf().notes.map((note) => ({
        ...note,
        form: 'approval',
        approval: {
          kind: 'tool-call' as const,
          name: 'linear.comment',
          because: 'It posts publicly, under the team’s name.',
          inputs: [{ name: 'body', value: 'Fixed.' }],
          status: 'pending' as const,
          edited: null,
          intent: null,
        },
      }));
      conversation.mockReturnValue(conversationOf({ notes: approval }));

      renderRun();

      await userEvent.click(
        screen.getByRole('button', { name: 'Approve linear.comment' }),
      );

      expect(answer).toHaveBeenCalledWith(
        expect.objectContaining({
          slug: 'acme',
          itemId: 'task_1:0',
          approve: true,
          ask: approval.findLast((note) => note.kind === 'asked')?.position,
        }),
      );

      expect(
        screen.getByRole('link', { name: 'Open in the inbox' }),
      ).toBeInTheDocument();
      expect(
        screen.getByRole('textbox', {
          name: 'Message Implementation',
        }),
      ).toBeInTheDocument();
    });

    it('still waits for you once it is suspended, pointing at the inbox without a conversation to name', () => {
      runs.mockReturnValue([run({ state: 'suspended' })]);

      const { container } = renderRun();

      expect(
        container.querySelector('[data-slot="run-waiting"]'),
      ).toHaveTextContent('Waiting for you');
      expect(
        screen.getByRole('link', { name: 'Answer in the inbox' }),
      ).toHaveAttribute('href', '/w/acme/inbox');
    });

    it('does not call a run that asked before doing anything empty', () => {
      runs.mockReturnValue([run({ state: 'suspended' })]);
      conversation.mockReturnValue(conversationOf({ notes: [] }));

      renderRun();

      expect(
        screen.queryByText(/before the agent started/),
      ).not.toBeInTheDocument();
      expect(screen.getByText('Waiting for you')).toBeInTheDocument();
    });

    it('catches up on its work once it goes back to it', () => {
      const client = new QueryClient();
      const invalidated = vi.spyOn(client, 'invalidateQueries');
      runs.mockReturnValue([run({ state: 'suspended', review: PENDING })]);

      const { rerender } = renderRun(client);
      invalidated.mockClear();

      runs.mockReturnValue([run({ state: 'claimed', review: PENDING })]);
      rerender(
        <QueryClientProvider client={client}>
          <MemoryRouter initialEntries={['/w/acme/team/team_1/runs/run_1']}>
            <Routes>
              <Route
                path="/w/:slug/team/:teamId/runs/:runId"
                element={<Run />}
              />
            </Routes>
          </MemoryRouter>
        </QueryClientProvider>,
      );

      expect(invalidated).toHaveBeenCalledWith({
        queryKey: ['journal', 'run_1'],
      });
    });
  });

  describe('once the person answered', () => {
    const asked = conversationOf().notes[0];
    const answered = {
      ...asked,
      position: 1,
      kind: 'answered',
      voice: 'person',
      tagged: [],
      runId: null,
      body: 'Drain webhook-retries first.',
      at: '2026-08-29T12:10:00.000Z',
      author: { id: 'user_1', name: 'Maya Chen', image: null },
      coAuthors: [],
    };
    const before = { ...step, text: 'queue-stats --all' };
    const after = {
      ...step,
      text: 'queue-drain webhook-retries',
      startedAt: '2026-08-29T12:15:00.000Z',
    };

    it('shows one run: its work before the question, the answer, then it carrying on', async () => {
      runs.mockReturnValue([run({ state: 'claimed', attempt: 2 })]);
      conversation.mockReturnValue(
        conversationOf({ progress: 'in-progress', notes: [asked, answered] }),
      );
      journal.mockReturnValue([
        {
          runId: 'run_1',
          attempt: 1,
          steps: [before],
          spans: [],
          marks: { startedAt: '2026-08-29T09:02:00.000Z' },
        },
        {
          runId: 'run_1',
          attempt: 2,
          steps: [after],
          spans: [],
          marks: { startedAt: '2026-08-29T12:11:00.000Z' },
        },
      ]);

      renderRun();

      for (const worked of screen.getAllByRole('button', {
        name: /^Work(ed|ing)/,
      })) {
        await userEvent.click(worked);
      }

      const question = screen.getByText('Which queue should I drain?');
      const answer = screen.getByText('Drain webhook-retries first.');
      const carrying = screen.getByText('queue-drain webhook-retries');

      expect(
        question.compareDocumentPosition(answer) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      expect(
        answer.compareDocumentPosition(carrying) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      expect(screen.getAllByText('queue-drain webhook-retries')).toHaveLength(
        1,
      );
      expect(screen.getAllByText('queue-stats --all')).toHaveLength(1);
      expect(
        screen.getByRole('button', { name: 'Worked 1 step' }),
      ).toBeInTheDocument();
      expect(
        screen.getByText('Implementation is working…'),
      ).toBeInTheDocument();
      expect(screen.queryByText('Waiting for you')).not.toBeInTheDocument();
    });
  });
});
