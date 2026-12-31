import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';

import {
  type AfterRun,
  Conversation,
  type Deciding,
} from '@/components/features/inbox/conversation/Conversation';
import { type FoldedVisit, type Note, openedAt } from '@/lib/inbox';
import type { ShownProgress } from '@/lib/run';

vi.mock('@/hooks/api/useSession', () => ({
  useSession: () => ({ data: { user: { id: 'user_1' } } }),
}));

const onboardingState = { data: undefined as unknown };

vi.mock('@/hooks/api/useOnboarding', () => ({
  useOnboarding: () => onboardingState,
}));

vi.mock('@/hooks/api/useGitHub', () => ({
  useGitHub: () => ({ data: undefined }),
}));

vi.mock('@/hooks/api/useRepositories', () => ({
  useRepositories: () => ({ data: [] }),
}));

const visitNotes = vi.fn((): Note[] | undefined => undefined);

vi.mock('@/hooks/api/useTaskNotes', () => ({
  useTaskNotes: () => ({
    data: visitNotes(),
    isError: false,
    isFetching: false,
    refetch: () => {},
  }),
}));

const AT = '2026-09-03T21:22:00.000Z';
const LATER = '2026-09-03T23:45:00.000Z';

const note = (position: number, at: string, station = 'Backlog'): Note => ({
  position,
  kind: 'asked',
  form: 'words',
  voice: 'station',
  station,
  stationColor: '#edc12b',
  stationPosition: 0,
  runId: null,
  body: `note ${position}`,
  at,
  author: null,
  agent: null,
  tagged: [],
  agentThread: null,
  viewOn: null,
  coAuthors: [],
  source: null,
  deferredTo: null,
  attachments: [],
  approval: null,
  failure: null,
  connection: null,
  resumption: null,
  move: null,
  suggestsClosing: false,
});

const APPROVAL = {
  kind: 'tool-call' as const,
  name: 'linear.comment',
  because: 'It posts publicly, under the team’s name.',
  inputs: [
    { name: 'issue', value: 'ENG-12' },
    { name: 'body', value: 'Fixed in #41.' },
  ],
  status: 'pending' as const,
  edited: null,
  intent: null,
  askedOf: null,
};

const trayNamed = (name: string): HTMLElement => {
  const tray = screen
    .getAllByRole('region', { name })
    .find((each) => each.dataset.slot === 'decision-tray');

  if (!tray) {
    throw new Error(`no decision tray named ${name}`);
  }

  return tray;
};

const CLOSING: AfterRun = {
  runId: 'run_1',
  content: <p>How the run went</p>,
};

const expectInOrder = (...texts: string[]) => {
  const shown = texts.map((text) => screen.getByText(text));

  for (const [at, each] of shown.slice(1).entries()) {
    expect(
      shown[at]?.compareDocumentPosition(each) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  }
};

const showing = (
  notes: ReturnType<typeof note>[],
  deciding?: Deciding,
  afterRun?: AfterRun,
  progress: ShownProgress | null = null,
  folded: readonly FoldedVisit[] = [],
) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <Conversation
          deciding={deciding}
          afterRun={afterRun}
          item={{
            id: 'item_1',
            taskId: 'task_1',
            teamId: 'team_1',
            createdAt: AT,
            station: {
              name: 'Backlog',
              color: '#edc12b',
              position: 0,
              count: 4,
            },
            progress,
            notes,
            folded,
          }}
          worked={[]}
          footer={null}
        />
      </MemoryRouter>
    </QueryClientProvider>,
  );

describe('Conversation', () => {
  it('marks one moment once', () => {
    showing([note(0, AT)]);

    expect(screen.getAllByText(openedAt(AT))).toHaveLength(1);
  });

  it('shows nothing for resolving and reopening', () => {
    const person = { voice: 'person' as const, kind: 'passed' as const };
    showing([
      note(0, AT),
      { ...note(1, LATER), ...person, form: 'resolved', body: 'Resolved.' },
      { ...note(2, LATER), ...person, kind: 'reopened', body: 'Reopened.' },
    ]);

    expect(screen.queryByText('Resolved.')).not.toBeInTheDocument();
    expect(screen.queryByText('Reopened.')).not.toBeInTheDocument();
    expect(screen.queryByText(openedAt(LATER))).not.toBeInTheDocument();
  });

  it('names no station over a note that shows itself', () => {
    onboardingState.data = { steps: [] };
    showing([{ ...note(0, AT), form: 'setup' }]);

    expect(screen.queryByText('Backlog')).not.toBeInTheDocument();
    onboardingState.data = undefined;
  });

  it('names the station over an ordinary one', () => {
    showing([note(0, AT)]);

    expect(screen.getByText('Backlog')).toBeInTheDocument();
  });

  it('marks a later moment of its own', () => {
    showing([note(0, AT), note(1, LATER, 'Implementation')]);

    expect(screen.getAllByText(openedAt(AT))).toHaveLength(1);
    expect(screen.getAllByText(openedAt(LATER))).toHaveLength(1);
  });

  it('puts a tool call up as the action itself, ready to run', () => {
    showing([{ ...note(0, AT), form: 'approval', approval: APPROVAL }], {
      pending: false,
      onDecide: vi.fn(),
    });

    expect(screen.getByText('Fixed in #41.')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Approve linear.comment' }),
    ).toBeInTheDocument();
  });

  it('hands what the person decided back to whoever answers it', async () => {
    const onDecide = vi.fn();
    showing([{ ...note(0, AT), form: 'approval', approval: APPROVAL }], {
      pending: false,
      onDecide,
    });

    await userEvent.click(
      screen.getByRole('button', { name: 'Approve linear.comment' }),
    );

    expect(onDecide).toHaveBeenCalledWith({ approve: true, body: '', ask: 0 });
  });

  it('docks only the newest ask, and titles an older approval as no longer applying', async () => {
    const onDecide = vi.fn();
    showing(
      [
        { ...note(0, AT), form: 'approval', approval: APPROVAL },
        { ...note(1, AT), kind: 'answered', voice: 'person' },
        {
          ...note(2, AT),
          form: 'approval',
          approval: { ...APPROVAL, name: 'github.merge' },
        },
      ],
      { pending: false, onDecide },
    );

    expect(
      screen.queryByRole('button', { name: 'Approve linear.comment' }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'No longer applies' }),
    ).toBeVisible();

    const tray = trayNamed('github.merge');
    await userEvent.click(
      within(tray).getByRole('button', { name: 'Approve github.merge' }),
    );

    expect(onDecide).toHaveBeenCalledWith({ approve: true, body: '', ask: 2 });
  });

  it('docks an open approval above the text bar, with a pill named by its tool where it was asked', () => {
    showing([{ ...note(0, AT), form: 'approval', approval: APPROVAL }], {
      pending: false,
      onDecide: vi.fn(),
    });

    const tray = trayNamed('linear.comment');
    expect(tray).toHaveAttribute('data-slot', 'decision-tray');
    expect(
      within(tray).getByRole('button', { name: 'Approve linear.comment' }),
    ).toBeVisible();
    expect(
      screen.getByRole('button', { name: 'Waiting for you linear.comment' }),
    ).toBeVisible();
  });

  it('names a docked approval by its intent as a question, where the agent gave one', () => {
    showing(
      [
        {
          ...note(0, AT),
          form: 'approval',
          approval: { ...APPROVAL, intent: 'post the fix on ENG-12' },
        },
      ],
      { pending: false, onDecide: vi.fn() },
    );

    expect(trayNamed('Post the fix on ENG-12?')).toBeVisible();
    expect(
      screen.getByRole('button', {
        name: 'Waiting for you Post the fix on ENG-12?',
      }),
    ).toBeVisible();
  });

  it('says nothing more on a decided approval once the run asks again', () => {
    showing(
      [
        {
          ...note(0, AT),
          form: 'approval',
          approval: { ...APPROVAL, status: 'approved' as const },
        },
        { ...note(1, AT), kind: 'answered', voice: 'person' },
        { ...note(2, AT), form: 'approval', approval: APPROVAL },
      ],
      { pending: false, onDecide: vi.fn() },
    );

    expect(
      screen.getByRole('heading', { name: 'Request approved' }),
    ).toBeVisible();
    expect(
      screen.queryByRole('heading', { name: 'No longer applies' }),
    ).not.toBeInTheDocument();
  });

  it('docks only the connection of the newest ask', () => {
    showing(
      [
        {
          ...note(0, AT),
          connection: {
            integration: 'linear',
            integrationName: 'Linear',
            personId: 'user_1',
            personName: 'Ola',
            met: false,
            newHost: null,
          },
        },
        { ...note(1, AT), kind: 'answered', voice: 'person' },
        { ...note(2, AT), form: 'approval', approval: APPROVAL },
      ],
      { pending: false, onDecide: vi.fn() },
    );

    expect(
      screen.queryByRole('button', { name: 'Waiting for you Connect Linear' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Connect' }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole('heading', { name: 'No longer applies' }),
    ).toBeVisible();
    expect(
      screen.getByText(
        (_, element) =>
          element?.tagName === 'P' &&
          element.textContent === 'The run asked you to connect Linear.',
      ),
    ).toBeVisible();
    expect(
      screen.getByRole('button', { name: 'Waiting for you linear.comment' }),
    ).toBeVisible();
  });

  it('keeps a decided approval in the thread', () => {
    showing(
      [
        {
          ...note(0, AT),
          form: 'approval',
          approval: { ...APPROVAL, status: 'approved' as const },
        },
      ],
      { pending: false, onDecide: vi.fn() },
    );

    expect(
      document.querySelector('[data-slot=decision-tray]'),
    ).not.toBeInTheDocument();
    expect(screen.getByText('Fixed in #41.')).toBeVisible();
  });

  it('shows the tool call without a decision to make where nobody can make one', () => {
    showing([{ ...note(0, AT), form: 'approval', approval: APPROVAL }]);

    expect(
      screen.queryByRole('button', { name: 'Approve linear.comment' }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Dismiss linear.comment' }),
    ).not.toBeInTheDocument();
  });

  it('closes a run once, after its last note, when a person answers in between', () => {
    const ran = { ...note(0, AT), runId: 'run_1' };
    showing(
      [
        ran,
        { ...note(1, LATER), voice: 'person', body: 'Go ahead' },
        { ...ran, position: 2, body: 'Done', at: LATER },
      ],
      undefined,
      CLOSING,
    );

    const closing = screen.getAllByText('How the run went');
    expect(closing).toHaveLength(1);
    expect(
      screen.getByText('Done').compareDocumentPosition(closing[0]) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('closes a run after its last shown note when a resolving note of it comes later', () => {
    const ran = { ...note(0, AT), runId: 'run_1', body: 'Done' };
    showing(
      [
        ran,
        {
          ...ran,
          position: 1,
          voice: 'person',
          kind: 'passed',
          form: 'resolved',
          body: 'Resolved.',
          at: LATER,
        },
      ],
      undefined,
      CLOSING,
    );

    const closing = screen.getAllByText('How the run went');
    expect(closing).toHaveLength(1);
    expect(
      screen.getByText('Done').compareDocumentPosition(closing[0]) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it('closes a run that has said nothing yet after the last note, above the working line', () => {
    showing([note(0, AT)], undefined, CLOSING, 'in-progress');

    expect(screen.getAllByText('How the run went')).toHaveLength(1);
    expectInOrder('note 0', 'How the run went', 'Backlog is working…');
  });

  it('closes a run where its hidden last note was, before a later run', () => {
    showing(
      [
        { ...note(0, AT), runId: 'run_0', body: 'Before' },
        {
          ...note(1, LATER),
          runId: 'run_1',
          voice: 'person',
          kind: 'passed',
          form: 'resolved',
          body: 'Resolved.',
        },
        { ...note(2, LATER), runId: 'run_2', body: 'Later' },
      ],
      undefined,
      CLOSING,
    );

    expect(screen.getAllByText('How the run went')).toHaveLength(1);
    expectInOrder('Before', 'How the run went', 'Later');
  });

  it('closes a run under the message that ended it, before a later run', () => {
    showing(
      [
        { ...note(0, AT), runId: 'run_1', body: 'Asked' },
        {
          ...note(1, LATER),
          runId: 'run_1',
          voice: 'person',
          body: 'Go ahead',
        },
        { ...note(2, LATER), runId: 'run_2', body: 'Later' },
      ],
      undefined,
      CLOSING,
    );

    expect(screen.getAllByText('How the run went')).toHaveLength(1);
    expectInOrder('Go ahead', 'How the run went', 'Later');
  });

  it('shows what the station said in an older turn', () => {
    showing([
      note(0, AT),
      { ...note(1, LATER), voice: 'person', body: 'Go ahead' },
      note(2, LATER),
    ]);

    expect(screen.getAllByLabelText('Message from Backlog')).toHaveLength(2);
    expect(
      screen.queryByRole('button', { name: /note 0/ }),
    ).not.toBeInTheDocument();
  });

  it('lets only the notes that come later arrive, not the ones it opened with', () => {
    const client = new QueryClient();
    const conversation = (notes: Note[]) => (
      <QueryClientProvider client={client}>
        <MemoryRouter>
          <Conversation
            item={{
              id: 'item_1',
              taskId: 'task_1',
              teamId: 'team_1',
              createdAt: AT,
              station: {
                name: 'Backlog',
                color: '#edc12b',
                position: 0,
                count: 4,
              },
              progress: null,
              notes,
              folded: [],
            }}
            worked={[]}
            footer={null}
          />
        </MemoryRouter>
      </QueryClientProvider>
    );
    const { rerender } = render(conversation([note(0, AT)]));

    rerender(conversation([note(0, AT), note(1, AT)]));

    const arrives = (body: string) =>
      screen.getByText(body).closest('li')?.className.includes('animate-in');
    expect(arrives('note 0')).toBe(false);
    expect(arrives('note 1')).toBe(true);
  });

  it('shows what was said at a later station open at the end, under its name', () => {
    const later: Note = {
      ...note(5, LATER, 'Implementation'),
      voice: 'person',
      kind: 'message',
      body: 'Leave billing paused',
      stationPosition: 2,
    };
    visitNotes.mockReturnValue([later]);

    showing([note(0, AT)], undefined, undefined, null, [
      {
        first: later,
        to: 5,
        endedAt: LATER,
        closing: null,
        answers: [],
        passedBack: false,
      },
    ]);

    expect(screen.getByText('Leave billing paused')).toBeVisible();
    expectInOrder('note 0', 'Implementation', 'Leave billing paused');
  });
  it('names the person who moved the task under the move', () => {
    const moved: Note = {
      ...note(2, LATER, 'Implementation'),
      kind: 'passed',
      body: 'Moved to Backlog.',
      move: {
        station: 'Backlog',
        by: 'person',
        person: { id: 'user_ada', name: 'Ada Lovelace', image: null },
        why: null,
      },
    };

    showing([note(0, AT), moved]);

    expect(screen.getByText('Ada Lovelace moved the task.')).toBeVisible();
  });

  it('names no person under a move the line made', () => {
    showing([
      {
        ...note(2, LATER, 'Implementation'),
        kind: 'passed',
        body: 'Moved to Completed. The pull request merged.',
        move: {
          station: 'Completed',
          by: 'line',
          person: null,
          why: 'The pull request merged.',
        },
      },
    ]);

    expect(screen.queryByText(/moved the task\./)).toBeNull();
  });
});
