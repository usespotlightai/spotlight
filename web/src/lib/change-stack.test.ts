import { describe, expect, it } from 'vitest';

import {
  answeredIn,
  type ChangeStack,
  changeStackPath,
  taskChangesPath,
  citedBy,
  currentStacks,
  filesOf,
  generating,
  inProgress,
  isLargeDiff,
  type LayerQuestion,
  layerAt,
  patchOf,
  type QuestionAnswer,
  revisionMarkOf,
  stackOfPublic,
  tallyOf,
  toReadAgain,
} from '@/lib/change-stack';

const checked = (status: 'waiting' | 'checked'): ChangeStack['check'] => ({
  command: 'npm test',
  status,
  reason: null,
  whole: null,
  layers: [],
});

const stack = (over: Partial<ChangeStack> = {}): ChangeStack => ({
  id: 'stack_1',
  runId: 'run_1',
  push: null,
  awaitingDraftSince: null,
  canGenerateAgain: false,
  waiting: null,
  waitsFor: null,
  repository: null,
  state: 'ready',
  failure: null,
  removed: [],
  check: null,
  files: [
    {
      path: 'src/invite.ts',
      previousPath: null,
      status: 'added',
      binary: false,
      hunks: [
        {
          id: 'h1',
          oldStart: 0,
          oldLines: 0,
          newStart: 1,
          newLines: 2,
          patch:
            '@@ -0,0 +1,2 @@\n+export class Invite {}\n+export const x = 1;',
        },
      ],
    },
    {
      path: 'src/routes.ts',
      previousPath: 'src/router.ts',
      status: 'renamed',
      binary: false,
      hunks: [
        {
          id: 'h2',
          oldStart: 1,
          oldLines: 2,
          newStart: 1,
          newLines: 2,
          patch: '@@ -1,2 +1,2 @@\n import a;\n-mount();\n+mount(invite);',
        },
        {
          id: 'h3',
          oldStart: 9,
          oldLines: 1,
          newStart: 9,
          newLines: 1,
          patch: '@@ -9 +9 @@\n-old\n+new',
        },
      ],
    },
  ],
  cohorts: [
    {
      id: 'c1',
      kind: 'change',
      title: 'Team invitations',
      intent: 'Let admins invite people',
      layers: [
        {
          id: 'c1.l1',
          title: 'Add the invitation model',
          summary: 'The model',
          hunks: [{ hunk: 'h1' }],
          notes: [
            { path: 'src/invite.ts', note: 'Adds the invitation model.' },
          ],
          questions: [],
          revision: null,
        },
        {
          id: 'c1.l2',
          title: 'Mount the invitation routes',
          summary: 'The routes',
          hunks: [{ hunk: 'h3' }, { hunk: 'h2' }],
          notes: [],
          questions: [],
          revision: null,
        },
      ],
    },
  ],
  ...over,
});

describe('changeStackPath', () => {
  it('sits under the run', () => {
    expect(changeStackPath('acme', 'team_1', 'run 1')).toBe(
      '/w/acme/team/team_1/runs/run%201/changes',
    );
  });
});

describe('taskChangesPath', () => {
  it('sits under the task', () => {
    expect(taskChangesPath('acme', 'team_1', 'task_1')).toBe(
      '/w/acme/team/team_1/tasks/task_1/changes',
    );
  });

  it('opens a repository', () => {
    expect(taskChangesPath('acme', 'team_1', 'task_1', 'acme/web')).toBe(
      '/w/acme/team/team_1/tasks/task_1/changes?repository=acme%2Fweb',
    );
  });
});

describe('currentStacks', () => {
  it('keeps the newest stack of each repository', () => {
    const newest = stack({ id: 'newest', repository: 'web' });
    const older = stack({ id: 'older', repository: 'web' });
    const api = stack({ id: 'api', repository: 'api' });

    expect(currentStacks([newest, older, api]).map((each) => each.id)).toEqual([
      'newest',
      'api',
    ]);
  });

  it('says whether a current stack is still generating', () => {
    expect(generating([stack({ state: 'generating' }), stack()])).toBe(true);
    expect(generating([stack(), stack({ state: 'generating' })])).toBe(false);
  });
});

describe('inProgress', () => {
  it('keeps polling while a stack generates or waits for its check', () => {
    expect(inProgress([stack({ check: checked('waiting') })])).toBe(true);
    expect(inProgress([stack({ check: checked('checked') })])).toBe(false);
    expect(inProgress([stack()])).toBe(false);
  });

  it('keeps polling while an answer waits for its grade', () => {
    const answering = (grading: QuestionAnswer['grading']) =>
      stack({
        cohorts: stack().cohorts.map((cohort) => ({
          ...cohort,
          layers: cohort.layers.map((layer) => ({
            ...layer,
            questions: [
              {
                ...ASKED,
                answered: {
                  ...MISSED,
                  reply: 'The routes.',
                  grading,
                  verdict: grading === 'graded' ? 'right' : null,
                },
              },
            ],
          })),
        })),
      });

    expect(inProgress([answering('pending')])).toBe(true);
    expect(inProgress([answering('graded')])).toBe(false);
    expect(inProgress([answering('failed')])).toBe(false);
  });
});

describe('layerAt', () => {
  it('finds the layer requested, with its position in its cohort', () => {
    const found = layerAt(stack(), 'c1.l2');

    expect(found?.layer.title).toBe('Mount the invitation routes');
    expect(found?.position).toBe(2);
    expect(found?.cohort.id).toBe('c1');
  });

  it('falls back to the first layer', () => {
    expect(layerAt(stack(), 'nope')?.layer.id).toBe('c1.l1');
    expect(layerAt(stack({ cohorts: [] }), null)).toBeNull();
  });
});

describe('filesOf', () => {
  it('gathers a layer’s hunks by file, in the diff’s order', () => {
    const [layer] = stack().cohorts[0]?.layers.slice(1) ?? [];
    const files = filesOf(stack(), layer);

    expect(files).toHaveLength(1);
    expect(files[0]?.file.path).toBe('src/routes.ts');
    expect(files[0]?.hunks.map((each) => each.id)).toEqual(['h2', 'h3']);
    expect(files[0]?.note).toBeNull();
  });

  it('gives each file the layer’s note on it', () => {
    const [layer] = stack().cohorts[0]?.layers ?? [];
    const [file] = filesOf(stack(), layer);

    expect(file.note).toBe('Adds the invitation model.');
  });
});

describe('patchOf', () => {
  it('heads a hunk with the paths either side of it', () => {
    const [added, renamed] = stack().files;

    expect(patchOf(added, added.hunks[0])).toMatch(
      /^--- \/dev\/null\n\+\+\+ b\/src\/invite\.ts\n@@/,
    );
    expect(patchOf(renamed, renamed.hunks[0])).toMatch(
      /^--- a\/src\/router\.ts\n\+\+\+ b\/src\/routes\.ts\n/,
    );
  });
});

describe('tallyOf', () => {
  it('counts the lines added and removed, not the header', () => {
    expect(tallyOf(stack().files[1]?.hunks ?? [])).toEqual({
      added: 2,
      removed: 2,
    });
  });
});

describe('isLargeDiff', () => {
  const hunk = (lines: number) => ({
    id: 'h1',
    oldStart: 0,
    oldLines: 0,
    newStart: 1,
    newLines: lines,
    patch: [
      '@@ -0,0 +1 @@',
      ...Array.from({ length: lines - 1 }, () => '+x'),
    ].join('\n'),
  });

  it('hides a diff over a thousand lines', () => {
    expect(isLargeDiff([hunk(600), hunk(401)])).toBe(true);
  });

  it('shows a diff of a thousand lines or fewer', () => {
    expect(isLargeDiff([hunk(1_000)])).toBe(false);
  });
});

const ASKED: LayerQuestion = {
  id: 'c1.l2.q1',
  question: 'What does the router mount now?',
  hunks: ['h3', 'h1', 'h2'],
  answered: null,
};

const MISSED: QuestionAnswer = {
  questionId: 'c1.l2.q1',
  reply: null,
  grading: 'graded',
  verdict: 'missed',
  feedback: null,
  expected: 'The invitation routes.',
  outdated: false,
};

describe('citedBy', () => {
  it('names each cited file once, at its first cited line, with the layer that shows it', () => {
    expect(citedBy(stack(), ASKED)).toEqual([
      { path: 'src/routes.ts', line: 9, layerId: 'c1.l2' },
      { path: 'src/invite.ts', line: 1, layerId: 'c1.l1' },
    ]);
  });
});

describe('answeredIn', () => {
  it('puts the answer on its question, and leaves other stacks as they are', () => {
    const asking = stack({
      cohorts: stack().cohorts.map((cohort) => ({
        ...cohort,
        layers: cohort.layers.map((layer) =>
          layer.id === 'c1.l2' ? { ...layer, questions: [ASKED] } : layer,
        ),
      })),
    });
    const other = { ...asking, id: 'stack_2' };

    const { stacks } = answeredIn(
      { stacks: [asking, other] },
      'stack_1',
      MISSED,
    );
    const layer = stacks[0]?.cohorts[0]?.layers[1];

    expect(layer.questions[0]?.answered).toEqual(MISSED);
    expect(toReadAgain(layer)).toBe(true);
    expect(stacks[1]).toBe(other);
  });

  it('asks nobody to read a layer again when every answer is right', () => {
    const layer = stack().cohorts[0]?.layers[1];
    const right = {
      ...layer,
      questions: [
        { ...ASKED, answered: { ...MISSED, verdict: 'right' as const } },
      ],
    };

    expect(toReadAgain(right)).toBe(false);
  });

  it('asks nobody to read a layer again before its answer is graded', () => {
    const layer = stack().cohorts[0]?.layers[1];
    const pending = {
      ...layer,
      questions: [
        {
          ...ASKED,
          answered: {
            ...MISSED,
            reply: 'The routes.',
            grading: 'pending' as const,
            verdict: null,
          },
        },
      ],
    };

    expect(toReadAgain(pending)).toBe(false);
  });
});

describe('revisionMarkOf', () => {
  const layer = stack().cohorts[0]?.layers[0];

  it('marks a layer that changed or is new since the previous stack', () => {
    expect(
      revisionMarkOf({
        ...layer,
        revision: { status: 'modified', previous: 'c1.l1' },
      })?.label,
    ).toBe('Changed');
    expect(
      revisionMarkOf({
        ...layer,
        revision: { status: 'added', previous: null },
      })?.label,
    ).toBe('New');
  });

  it('marks nothing on an unchanged layer, or a stack that follows no earlier stack', () => {
    expect(
      revisionMarkOf({
        ...layer,
        revision: { status: 'unchanged', previous: 'c1.l1' },
      }),
    ).toBeNull();
    expect(revisionMarkOf({ ...layer, revision: null })).toBeNull();
  });

  it('asks nobody to read a layer again for an answer to earlier code', () => {
    expect(
      toReadAgain({
        ...layer,
        questions: [{ ...ASKED, answered: { ...MISSED, outdated: true } }],
      }),
    ).toBe(false);
  });
});

describe('stackOfPublic', () => {
  it('keeps why a stack failed, for a visitor to read', () => {
    const failure = 'The change is too large for one change stack.';

    expect(
      stackOfPublic({
        id: 'stack_1',
        repository: 'acme/app',
        state: 'failed',
        failure,
        files: [],
        cohorts: [],
        removed: [],
      }).failure,
    ).toBe(failure);
  });
});
