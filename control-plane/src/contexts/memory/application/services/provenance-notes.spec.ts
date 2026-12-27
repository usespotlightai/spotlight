import type { PeoplePort } from '@memory/application/ports/people.port';
import { lookUpOnce } from '@memory/application/services/people-lookup';
import { provenanceNotes } from '@memory/application/services/provenance-notes';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { describe, expect, it } from 'vitest';

const people = partial<PeoplePort>({
  find: async () => ({ name: 'Maya Chen', image: 'https://a/1.png' }),
});

describe('provenanceNotes', () => {
  it('names the teammate behind each cited note, and no one behind words from another tool', async () => {
    const found = await provenanceNotes(
      [
        { position: 1, by: 'person', author: UserId.of('user_1'), text: 'A.' },
        { position: 2, by: 'world', author: null, text: 'B.' },
        { position: 3, by: 'person', author: UserId.of('user_1'), text: 'C.' },
      ],
      [1, 2],
      lookUpOnce(people),
    );

    expect(found).toEqual([
      {
        position: 1,
        by: 'person',
        author: { id: 'user_1', name: 'Maya Chen', image: 'https://a/1.png' },
        text: 'A.',
      },
      { position: 2, by: 'world', author: null, text: 'B.' },
    ]);
  });

  it('names the teammate who wrote words that came in from another tool, which stay from outside', async () => {
    const found = await provenanceNotes(
      [{ position: 1, by: 'world', author: UserId.of('user_1'), text: 'A.' }],
      [1],
      lookUpOnce(people),
    );

    expect(found).toEqual([
      {
        position: 1,
        by: 'world',
        author: { id: 'user_1', name: 'Maya Chen', image: 'https://a/1.png' },
        text: 'A.',
      },
    ]);
  });
});
