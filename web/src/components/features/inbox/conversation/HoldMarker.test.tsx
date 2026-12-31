import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';

import { HoldMarker } from '@/components/features/inbox/conversation/HoldMarker';
import type { Note } from '@/lib/inbox';

const note = (over: Partial<Note>): Note => ({
  position: 3,
  kind: 'message',
  form: 'resumed',
  voice: 'person',
  station: 'Implementation',
  stationColor: '#5c66d9',
  stationPosition: 2,
  runId: null,
  body: '',
  attachments: [],
  at: '2026-11-16T09:00:00.000Z',
  author: { id: 'user_1', name: 'Sam Rivera', image: null },
  agent: null,
  tagged: [],
  agentThread: null,
  viewOn: null,
  coAuthors: [],
  source: null,
  deferredTo: null,
  approval: null,
  failure: null,
  connection: null,
  resumption: null,
  move: null,
  suggestsClosing: false,
  ...over,
});

describe('HoldMarker', () => {
  it('says who put the task on hold', () => {
    render(<HoldMarker note={note({ form: 'held' })} />);

    expect(
      screen.getByText(
        'Sam Rivera put this task on hold. Resume the line to continue.',
      ),
    ).toBeInTheDocument();
  });

  it('says where the task went after the line resumed, and shows the summary', () => {
    render(
      <HoldMarker
        note={note({
          resumption: {
            next: 'move-on',
            station: 'Review',
            summary: 'I bounded the queue.',
          },
        })}
      />,
    );

    expect(
      screen.getByText('Sam Rivera resumed the line. Task moved to Review.'),
    ).toBeInTheDocument();
    expect(screen.getByText('I bounded the queue.')).toBeInTheDocument();
  });

  it('says when the task runs again at its station', () => {
    render(
      <HoldMarker
        note={note({
          resumption: {
            next: 'continue',
            station: 'Implementation',
            summary: null,
          },
        })}
      />,
    );

    expect(
      screen.getByText(
        'Sam Rivera resumed the line. Running again at Implementation.',
      ),
    ).toBeInTheDocument();
  });

  it('says only that the hold ended when no person ended it', () => {
    const { container } = render(
      <HoldMarker
        note={note({
          voice: 'world',
          author: null,
          resumption: {
            next: 'continue',
            station: 'Implementation',
            summary: null,
          },
        })}
      />,
    );

    expect(container).toHaveTextContent(
      /^The hold ended\. Running again at Implementation\.$/,
    );
  });
});
