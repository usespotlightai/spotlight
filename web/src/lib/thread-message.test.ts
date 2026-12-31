import { describe, expect, it } from 'vitest';

import type { Note } from '@/lib/inbox';
import { marksIn } from '@/lib/thread-message';

const NINE = new Date(2026, 11, 1, 9, 0).toISOString();
const TEN = new Date(2026, 11, 1, 10, 0).toISOString();
const NEXT_DAY = new Date(2026, 11, 2, 10, 0).toISOString();

const written = (over: Partial<Note>): Note => ({
  position: 1,
  kind: 'passed',
  form: 'words',
  voice: 'station',
  station: 'Implementation',
  stationColor: '#edc12b',
  stationPosition: 2,
  runId: null,
  body: 'Moved to Backlog.',
  at: '2026-11-30T22:36:04.000Z',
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
  ...over,
});

const note = (position: number, at: string, over: Partial<Note>): Note =>
  written({
    position,
    at,
    author: { id: 'u', name: 'Sam', image: null },
    ...over,
  });

describe('marksIn', () => {
  it('marks a signed message only on a new day, as it shows its own time', () => {
    const notes = [note(1, TEN, {}), note(2, NEXT_DAY, {})];

    expect([...marksIn({ createdAt: NINE, notes })]).toEqual([2]);
  });

  it('marks one without a signature, or about a hold, at another time too', () => {
    const notes = [
      note(1, TEN, { author: null }),
      note(2, NINE, { form: 'held' }),
    ];

    expect([...marksIn({ createdAt: NINE, notes })]).toEqual([1, 2]);
  });
});
