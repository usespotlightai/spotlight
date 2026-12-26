import { InvalidChangeStackError } from '@change-review/domain/exceptions/invalid-change-stack.error';
import { DraftedStack } from '@change-review/domain/services/drafted-stack';
import type { DraftedLayer } from '@change-review/domain/value-objects/stack-cohort.vo';
import {
  cpuMsOf,
  LINEAR_WITHIN_MS,
} from '@shared-kernel/domain/cpu-time.fake-spec';
import { describe, expect, it } from 'vitest';

const layer = (hunks: string[], cited: string[] = []): DraftedLayer => ({
  title: 'Add invite',
  summary: 'The function',
  dependsOn: [],
  hunks: hunks.map((hunk) => ({ hunk })),
  notes: [],
  questions: [{ question: 'Why?', answer: 'Because.', hunks: cited }],
});

const read = (layers: DraftedLayer[]) =>
  DraftedStack.cohorts([
    { kind: 'change', title: 'Invitations', intent: 'Invite people', layers },
  ])[0]?.layers ?? [];

const problemsOf = (read: () => unknown): string[] => {
  try {
    read();
  } catch (error) {
    if (error instanceof InvalidChangeStackError) {
      return error.problems.map((each) => each.message);
    }
    throw error;
  }
  return [];
};

describe('DraftedStack', () => {
  it('reads the hunks a session placed', () => {
    expect(read([layer(['h1', 'h2'])])[0]?.hunks).toEqual([
      { hunk: 'h1' },
      { hunk: 'h2' },
    ]);
  });

  it('reads a note on a renamed file by the path the file has now', () => {
    expect(
      read([
        {
          ...layer(['h1']),
          notes: [
            {
              path: 'src/new.ts (renamed from src/old.ts)',
              note: 'Renames it',
            },
          ],
        },
      ])[0]?.notes,
    ).toEqual([{ path: 'src/new.ts', note: 'Renames it' }]);
  });

  it('reports every placed hunk that names no hunk, so the next draft can mend it', () => {
    expect(
      problemsOf(() =>
        DraftedStack.cohorts([
          {
            kind: 'change',
            title: 'Invitations',
            intent: 'Invite people',
            layers: [layer(['h1']), layer(['hx', ''])],
          },
        ]),
      ),
    ).toEqual([
      'cohort 1, layer 2 names hx, which is not in the diff',
      'cohort 1, layer 2 names nothing, which is not in the diff',
    ]);
  });

  it('drops only the citations of a question that name no hunk', () => {
    expect(
      read([layer(['h1'], ['h1', 'H7 '])])[0]?.questions[0]?.hunks,
    ).toEqual(['h1']);
  });

  it('reads a path with many renames quickly', () => {
    const renames = ' (renamed from a'.repeat(60_000);
    const pathOf = (path: string) =>
      read([{ ...layer(['h1']), notes: [{ path, note: 'Renames it' }] }])[0]
        ?.notes[0]?.path;

    expect(
      cpuMsOf(() => {
        expect(pathOf(`b.ts${renames}`)).toBe(`b.ts${renames}`);
        expect(pathOf(`b (1)${renames})`)).toBe('b (1)');
      }),
    ).toBeLessThan(LINEAR_WITHIN_MS);
  });
});
