import { arranged } from '@change-review/domain/services/arrange-stack';
import type {
  DiffFacts,
  FileClass,
} from '@change-review/domain/services/diff-facts';
import {
  Diff,
  type DiffFile,
} from '@change-review/domain/value-objects/diff.vo';
import type {
  ProposedCohort,
  ProposedLayer,
} from '@change-review/domain/value-objects/stack-cohort.vo';
import { HunkId } from '@change-review/domain/value-objects/stack-ids';
import { optionalItems } from '@change-review/testing/optional-items.fake-spec';
import { describe, expect, it } from 'vitest';

const file = (id: string, path: string, line: string): DiffFile => ({
  path,
  previousPath: null,
  status: 'modified',
  binary: false,
  hunks: [
    {
      id: HunkId.of(id),
      oldStart: 1,
      oldLines: 1,
      newStart: 1,
      newLines: 1,
      patch: `@@ -1 +1 @@\n-before\n+${line}`,
    },
  ],
});

const factsOf = (
  diff: Diff,
  classes: Record<string, FileClass>,
): DiffFacts => ({
  hunks: diff.files.flatMap((each) =>
    each.hunks.map((hunk) => {
      const fileClass = classes[each.path] ?? 'source';

      return {
        hunk: hunk.id,
        path: each.path,
        fileClass,
        incidental: fileClass === 'lockfile' || fileClass === 'generated',
        renamed: false,
        moved: false,
        linkable: fileClass === 'source',
        defines: [],
        outside: [],
      };
    }),
  ),
  links: [],
  imports: [],
});

const DIFF = Diff.of([
  file('h1', 'src/schema.ts', 'invitation table'),
  file('h2', 'package-lock.json', '"zod": "4.4.3"'),
  file('h3', 'src/api.ts', 'POST /invitations'),
  file('h4', 'web/src/lib/api/types.gen.ts', 'export type Invite = {}'),
]);

const FACTS = factsOf(DIFF, {
  'package-lock.json': 'lockfile',
  'web/src/lib/api/types.gen.ts': 'generated',
});

const layer = (
  title: string,
  hunks: string[],
  dependsOn: ProposedLayer['dependsOn'] = [],
): ProposedLayer => ({
  title,
  summary: title,
  dependsOn,
  hunks: hunks.map((hunk) => ({ hunk: HunkId.of(hunk) })),
  notes: hunks.map((hunk) => ({
    path: DIFF.fileOf(HunkId.of(hunk))?.path ?? hunk,
    note: `Why ${title} changes`,
  })),
  questions: [],
});

describe('arranged', () => {
  it('puts incidental hunks in a cohort of their own, last', () => {
    const proposed: ProposedCohort[] = [
      {
        kind: 'change',
        title: 'Invitations',
        intent: 'Invite people',
        layers: [layer('Model', ['h1']), layer('API', ['h3'])],
      },
    ];

    const cohorts = arranged(DIFF, FACTS, proposed);

    expect(cohorts).toHaveLength(2);
    expect(cohorts[1]).toMatchObject({
      kind: 'incidental',
      title: 'Update lockfiles and generated files',
    });
    expect(cohorts[1]?.layers[0]?.hunks.map((each) => each.hunk)).toEqual([
      'h2',
      'h4',
    ]);
    expect(cohorts[1]?.layers[0]?.notes).toEqual([]);
  });

  it('says what the incidental hunks are, and how many', () => {
    const saidOf = (classes: Record<string, FileClass>) => {
      const [incidental] = optionalItems(
        arranged(DIFF, factsOf(DIFF, classes), []),
      );

      return [incidental?.intent, incidental?.layers[0]?.summary];
    };

    expect(
      saidOf({
        'package-lock.json': 'lockfile',
        'web/src/lib/api/types.gen.ts': 'generated',
      }),
    ).toEqual([
      'Incidental changes to lockfiles and generated files. They need no review on their own.',
      'Spotlight recognised 2 hunks as incidental.',
    ]);
    expect(saidOf({ 'package-lock.json': 'lockfile' })).toEqual([
      'Incidental changes to lockfiles. They need no review on their own.',
      'Spotlight recognised 1 hunk as incidental.',
    ]);
  });

  it('takes incidental changes back out of the proposal, renumbering what depends on what', () => {
    const proposed: ProposedCohort[] = [
      {
        kind: 'change',
        title: 'Invitations',
        intent: 'Invite people',
        layers: [
          layer('Lockfile', ['h2']),
          layer('Model', ['h1']),
          layer(
            'API',
            ['h3'],
            [
              { layer: 1, because: ['zod'] },
              { layer: 2, because: ['invitation'] },
            ],
          ),
        ],
      },
    ];

    const [cohort] = optionalItems(arranged(DIFF, FACTS, proposed));

    expect(cohort?.layers.map((each) => each.title)).toEqual(['Model', 'API']);
    expect(cohort?.layers[1]?.dependsOn).toEqual([
      { layer: 1, because: ['invitation'] },
    ]);
  });

  it('drops the notes on files whose hunks are incidental', () => {
    const proposed: ProposedCohort[] = [
      {
        kind: 'change',
        title: 'Invitations',
        intent: 'Invite people',
        layers: [layer('Model', ['h1', 'h2'])],
      },
    ];

    const [cohort] = optionalItems(arranged(DIFF, FACTS, proposed));

    expect(cohort?.layers[0]?.notes).toEqual([
      { path: 'src/schema.ts', note: 'Why Model changes' },
    ]);
  });

  it('keeps a question only with the cited hunks that stay in the cohort', () => {
    const asked = (hunks: string[]) => ({
      question: `What does ${hunks.join(' and ')} show?`,
      answer: 'The invitation flow.',
      hunks: hunks.map((each) => HunkId.of(each)),
    });

    const [cohort] = optionalItems(
      arranged(DIFF, FACTS, [
        {
          kind: 'change',
          title: 'Invitations',
          intent: 'Let admins invite people',
          layers: [
            {
              ...layer('Everything', ['h1', 'h2', 'h3']),
              questions: [asked(['h1', 'h2']), asked(['h2'])],
            },
          ],
        },
      ]),
    );

    expect(cohort?.layers[0]?.questions).toEqual([
      { ...asked(['h1', 'h2']), hunks: [HunkId.of('h1')] },
    ]);
  });

  it('leaves a layer without hunks and a dependency past the last layer for the checks to refuse, shifted past the layers taken out', () => {
    const [cohort] = optionalItems(
      arranged(DIFF, FACTS, [
        {
          kind: 'change',
          title: 'Invitations',
          intent: 'Invite people',
          layers: [
            layer('Nothing', []),
            layer('Lockfile', ['h2']),
            layer('Model', ['h1'], [{ layer: 9, because: ['Invite'] }]),
          ],
        },
      ]),
    );

    expect(cohort?.layers.map((each) => each.title)).toEqual([
      'Nothing',
      'Model',
    ]);
    expect(cohort?.layers[1]?.dependsOn).toEqual([
      { layer: 8, because: ['Invite'] },
    ]);
  });

  it('keeps each dependency a layer names, for the checks to judge', () => {
    const [cohort] = optionalItems(
      arranged(DIFF, FACTS, [
        {
          kind: 'change',
          title: 'Invitations',
          intent: 'Invite people',
          layers: [
            layer('Model', ['h1']),
            layer(
              'API',
              ['h3'],
              [
                { layer: 1, because: ['  '] },
                { layer: 1, because: ['Invite'] },
              ],
            ),
          ],
        },
      ]),
    );

    expect(cohort?.layers[1]?.dependsOn).toEqual([
      { layer: 1, because: ['  '] },
      { layer: 1, because: ['Invite'] },
    ]);
  });

  it('keeps a dependency on a later incidental layer for the checks to refuse', () => {
    const [cohort] = optionalItems(
      arranged(DIFF, FACTS, [
        {
          kind: 'change',
          title: 'Invitations',
          intent: 'Invite people',
          layers: [
            layer('Model', ['h1']),
            layer('API', ['h3'], [{ layer: 3, because: ['zod'] }]),
            layer('Lockfile', ['h2']),
          ],
        },
      ]),
    );

    expect(cohort?.layers.map((each) => each.title)).toEqual(['Model', 'API']);
    expect(cohort?.layers[1]?.dependsOn).toEqual([
      { layer: 3, because: ['zod'] },
    ]);
  });

  it('keeps a dependency on a layer that is no whole number as it was proposed, for the checks to refuse', () => {
    const [cohort] = optionalItems(
      arranged(DIFF, FACTS, [
        {
          kind: 'change',
          title: 'Invitations',
          intent: 'Invite people',
          layers: [
            layer('Lockfile', ['h2']),
            layer('Model', ['h1'], [{ layer: 1.5, because: ['Invite'] }]),
          ],
        },
      ]),
    );

    expect(cohort?.layers.map((each) => each.title)).toEqual(['Model']);
    expect(cohort?.layers[0]?.dependsOn).toEqual([
      { layer: 1.5, because: ['Invite'] },
    ]);
  });

  it('leaves a proposal alone where nothing is incidental', () => {
    const plain = Diff.of([file('h1', 'src/a.ts', 'const a = 1;')]);
    const proposed: ProposedCohort[] = [
      {
        kind: 'change',
        title: 'A',
        intent: 'A',
        layers: [layer('A', ['h1'])],
      },
    ];

    expect(arranged(plain, factsOf(plain, {}), proposed)).toEqual(proposed);
  });
});
