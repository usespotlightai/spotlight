import { describe, expect, it } from 'vitest';

import { previewOf } from '@/lib/folded-visit';
import type { FoldedVisit, Note } from '@/lib/inbox';

const note = (over: Partial<Note>): Note => ({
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

const closedBy = (closing: Note): FoldedVisit => ({
  first: note({ position: 0, kind: 'asked', body: 'Which queue?' }),
  to: closing.position,
  endedAt: closing.at,
  closing,
  answers: [],
  passedBack: false,
});

describe('previewOf', () => {
  it('names the person who moved the task, where a person did', () => {
    expect(
      previewOf(
        closedBy(
          note({
            body: 'Moved to Backlog. The person who moved it gave this reason:\n\nWrong image.',
            move: {
              station: 'Backlog',
              by: 'person',
              person: { id: 'user_ada', name: 'Ada Lovelace', image: null },
              why: 'Wrong image.',
            },
          }),
        ),
      ),
    ).toBe('Moved to Backlog by Ada Lovelace: Wrong image.');
  });

  it('shows what the line said, where the line moved the task', () => {
    expect(
      previewOf(
        closedBy(
          note({
            body: 'Moved to Completed. The pull request merged.',
            move: {
              station: 'Completed',
              by: 'line',
              person: null,
              why: 'The pull request merged.',
            },
          }),
        ),
      ),
    ).toBe('Moved to Completed. The pull request merged.');
  });

  it('shows the first line of the closing note', () => {
    expect(previewOf(closedBy(note({ body: '\nPassed it on.\nMore.' })))).toBe(
      'Passed it on.',
    );
  });
});
