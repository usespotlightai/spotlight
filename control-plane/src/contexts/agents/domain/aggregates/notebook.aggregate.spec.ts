import { Notebook } from '@agents/domain/aggregates/notebook.aggregate';
import { NotebookChangedError } from '@agents/domain/exceptions/notebook-changed.error';
import { NotebookAuthor } from '@agents/domain/value-objects/notebook-author.vo';
import { NotebookBody } from '@agents/domain/value-objects/notebook-body.vo';
import { JUNO, NOON } from '@agents/domain/woken-agent.fake-spec';
import { describe, expect, it } from 'vitest';

const revision = (base: number, body: string) => ({
  base,
  body: NotebookBody.of(body),
  by: NotebookAuthor.of({ kind: 'person', id: 'ann' }),
  at: NOON,
});

const empty = () => Notebook.start(JUNO.id, JUNO.workspaceId);

describe('Notebook', () => {
  it('numbers its revisions from one', () => {
    const written = empty().revise(revision(0, 'One')).revise(revision(1, ''));

    expect(written.version).toBe(2);
    expect(written.newest?.body.value).toBe('');
  });

  it('refuses a revision of something older than the newest', () => {
    expect(() =>
      empty().revise(revision(0, 'One')).revise(revision(0, 'Two')),
    ).toThrow(NotebookChangedError);
  });

  it('writes no revision that says the same', () => {
    const written = empty().revise(revision(0, 'One'));

    expect(written.revise(revision(1, 'One'))).toBe(written);
  });

  it('holds 8,000 characters', () => {
    expect(NotebookBody.of('x'.repeat(8_000)).value).toHaveLength(8_000);
    expect(() => NotebookBody.of('x'.repeat(8_001))).toThrow(/8,?000/);
  });
});
