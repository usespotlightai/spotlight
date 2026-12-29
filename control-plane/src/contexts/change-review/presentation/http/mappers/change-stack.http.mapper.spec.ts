import type { PublicChangeStackDto } from '@change-review/application/dto/change-stack.dto';
import { ChangeStackHttpMapper } from '@change-review/presentation/http/mappers/change-stack.http.mapper';
import { firstOf } from '@shared-kernel/domain/item-at';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { describe, expect, it } from 'vitest';

describe('ChangeStackHttpMapper', () => {
  it('shows each layer with its hunks and one note per file', () => {
    const response = ChangeStackHttpMapper.toResponse({
      stacks: [
        {
          id: 'stack-1',
          repository: null,
          state: 'ready',
          failure: null,
          startedAt: '2026-09-16T10:00:00.000Z',
          completedAt: '2026-09-16T10:01:00.000Z',
          files: [
            {
              path: 'src/invite.ts',
              previousPath: null,
              status: 'modified',
              binary: false,
              hunks: [
                {
                  id: 'h1',
                  oldStart: 1,
                  oldLines: 1,
                  newStart: 1,
                  newLines: 1,
                  patch: '@@ -1 +1 @@\n-a\n+b',
                },
              ],
            },
          ],
          cohorts: [
            {
              id: 'c1',
              kind: 'change',
              title: 'Invitations',
              intent: 'Invite people',
              layers: [
                {
                  id: 'c1.l1',
                  title: 'Add invite',
                  summary: 'The function',
                  dependsOn: [],
                  hunks: [{ hunk: 'h1' }],
                  notes: [
                    {
                      path: 'src/invite.ts',
                      note: 'Adds the invite function.',
                    },
                  ],
                  questions: [
                    {
                      id: 'c1.l1.q1',
                      question: 'Who gets the invitation?',
                      hunks: ['h1'],
                      answered: {
                        questionId: 'c1.l1.q1',
                        reply: null,
                        grading: 'graded',
                        verdict: 'missed',
                        feedback: null,
                        expected: null,
                        outdated: true,
                      },
                    },
                  ],
                  revision: { status: 'modified', previous: 'c1.l2' },
                },
              ],
            },
          ],
          removed: [
            {
              previous: 'c1.l2',
              cohort: 'Invitations',
              title: 'Add invite emails',
            },
          ],
          check: null,
          runId: 'run-1',
          push: null,
          waitsFor: null,
          awaitingDraftSince: null,
          canGenerateAgain: false,
        },
      ],
    });

    expect(
      JSON.parse(JSON.stringify(response.stacks[0]?.cohorts[0]?.layers[0])),
    ).toEqual({
      id: 'c1.l1',
      title: 'Add invite',
      summary: 'The function',
      hunks: [{ hunk: 'h1' }],
      notes: [{ path: 'src/invite.ts', note: 'Adds the invite function.' }],
      questions: [
        {
          id: 'c1.l1.q1',
          question: 'Who gets the invitation?',
          hunks: ['h1'],
          answered: {
            questionId: 'c1.l1.q1',
            reply: null,
            grading: 'graded',
            verdict: 'missed',
            feedback: null,
            expected: null,
            outdated: true,
          },
        },
      ],
      revision: { status: 'modified', previous: 'c1.l2' },
    });
    expect(JSON.parse(JSON.stringify(response.stacks[0]?.removed))).toEqual([
      { previous: 'c1.l2', cohort: 'Invitations', title: 'Add invite emails' },
    ]);
  });

  it('maps what the check ran and what each step printed', () => {
    const step = {
      step: 'whole',
      passed: true,
      output: 'ok',
      durationMs: 1200,
    };
    const response = ChangeStackHttpMapper.toResponse({
      stacks: [
        {
          id: 'stack_1',
          repository: null,
          state: 'ready',
          failure: null,
          startedAt: '2026-10-03T10:00:00.000Z',
          completedAt: null,
          files: [],
          cohorts: [],
          removed: [],
          check: {
            command: 'npm test',
            status: 'checked',
            skip: null,
            wholeFailed: true,
            unchecked: { contents: [], submodules: [] },
            whole: step,
            layers: [step],
          },
          runId: null,
          push: { head: 'b'.repeat(40), pushedBy: 'octocat' },
          waitsFor: null,
          awaitingDraftSince: null,
          canGenerateAgain: false,
        },
      ],
    });

    expect(JSON.parse(JSON.stringify(response.stacks[0]?.check))).toEqual({
      command: 'npm test',
      status: 'checked',
      reason:
        'The finished change fails the check. Spotlight didn’t check its layers one by one.',
      whole: step,
      layers: [step],
    });
  });

  it('says which run or which push the stack shows', () => {
    const stack = {
      id: 'stack_1',
      repository: null,
      state: 'ready' as const,
      failure: null,
      startedAt: '2026-10-03T10:00:00.000Z',
      completedAt: null,
      files: [],
      cohorts: [],
      removed: [],
      check: null,
    };

    const response = ChangeStackHttpMapper.toResponse({
      stacks: [
        {
          ...stack,
          runId: 'run-1',
          push: null,
          waitsFor: {
            reason: 'usage-limit',
            until: '2026-12-10T14:00:00.000Z',
            stopsAt: null,
            quiet: null,
            image: null,
            harness: null,
          },
          awaitingDraftSince: '2026-12-10T11:46:00.000Z',
          canGenerateAgain: false,
        },
        {
          ...stack,
          runId: null,
          push: { head: 'b'.repeat(40), pushedBy: null },
          waitsFor: null,
          awaitingDraftSince: null,
          canGenerateAgain: false,
        },
      ],
    });

    expect(
      JSON.parse(
        JSON.stringify(
          response.stacks.map((each) => ({
            runId: each.runId,
            push: each.push,
            waiting: each.waiting,
            waitsFor: each.waitsFor,
            awaitingDraftSince: each.awaitingDraftSince,
            canGenerateAgain: false,
          })),
        ),
      ),
    ).toEqual([
      {
        runId: 'run-1',
        push: null,
        waiting: 'Waiting for the usage limit to reset.',
        waitsFor: {
          reason: 'usage-limit',
          until: '2026-12-10T14:00:00.000Z',
          stopsAt: null,
          quiet: null,
          image: null,
          harness: null,
        },
        awaitingDraftSince: '2026-12-10T11:46:00.000Z',
        canGenerateAgain: false,
      },
      {
        runId: null,
        push: { head: 'b'.repeat(40), pushedBy: null },
        waiting: null,
        waitsFor: null,
        awaitingDraftSince: null,
        canGenerateAgain: false,
      },
    ]);
  });
});

describe('ChangeStackHttpMapper for the public', () => {
  const keysOf = (value: object | undefined) => Object.keys(value ?? {}).sort();

  const privateFields = {
    check: { command: 'npm test' },
    runId: 'run-1',
    push: { head: 'abc', pushedBy: 'octocat' },
    startedAt: '2026-09-16T10:00:00.000Z',
    waitsFor: { reason: 'hosts-offline', quiet: { hosts: ['build-box'] } },
  };

  const response = ChangeStackHttpMapper.toPublicResponse({
    stacks: [
      partial<PublicChangeStackDto>({
        id: 'stack-1',
        repository: 'acme/api',
        state: 'ready',
        files: [
          {
            path: 'src/invite.ts',
            previousPath: null,
            status: 'modified',
            binary: false,
            hunks: [
              {
                id: 'h1',
                oldStart: 1,
                oldLines: 1,
                newStart: 1,
                newLines: 1,
                patch: '@@ -1 +1 @@\n-a\n+b',
              },
            ],
          },
        ],
        cohorts: [
          {
            id: 'c1',
            kind: 'change',
            title: 'Invitations',
            intent: 'Invite people',
            layers: [
              {
                id: 'c1.l1',
                title: 'Add invite',
                summary: 'The function',
                dependsOn: [],
                hunks: [{ hunk: 'h1' }],
                notes: [{ path: 'src/invite.ts', note: 'Adds it.' }],
                questions: [
                  Object.assign(
                    {
                      id: 'c1.l1.q1',
                      question: 'Who gets the invitation?',
                      hunks: ['h1'],
                    },
                    { answered: { reply: 'Secret', expected: 'Secret' } },
                  ),
                ],
                revision: { status: 'modified', previous: 'c1.l0' },
              },
            ],
          },
        ],
        removed: [{ previous: 'c9.l1', cohort: 'Old', title: 'Gone' }],
        ...privateFields,
      }),
    ],
  });
  const stack = firstOf(response.stacks);
  const cohort = stack === undefined ? undefined : firstOf(stack.cohorts);
  const layer = cohort === undefined ? undefined : firstOf(cohort.layers);

  it('names exactly the fields of a stack that anybody may read', () => {
    expect(keysOf(stack)).toEqual([
      'cohorts',
      'failure',
      'files',
      'id',
      'removed',
      'repository',
      'state',
    ]);
  });

  it.each([
    ['too-large', 'The change is too large for one change stack.'],
    ['insufficient-credits', 'Spotlight didn’t get a usable draft.'],
  ] as const)(
    'says why a stack failed (%s), but nothing about the workspace’s model provider',
    (failure, text) => {
      const failed = ChangeStackHttpMapper.toPublicResponse({
        stacks: [
          partial<PublicChangeStackDto>({
            state: 'failed',
            failure,
            files: [],
            cohorts: [],
            removed: [],
          }),
        ],
      });

      expect(firstOf(failed.stacks)?.failure).toContain(text);
    },
  );

  it('names exactly the fields of a layer', () => {
    expect(keysOf(layer)).toEqual([
      'hunks',
      'id',
      'notes',
      'questions',
      'revision',
      'summary',
      'title',
    ]);
  });

  it('shows a question without any answer', () => {
    expect(
      keysOf(layer === undefined ? undefined : firstOf(layer.questions)),
    ).toEqual(['hunks', 'id', 'question']);
  });

  it('carries none of what stays private', () => {
    const body = JSON.stringify(response);

    for (const hidden of ['npm test', 'run-1', 'octocat', 'broke', 'Secret']) {
      expect(body).not.toContain(hidden);
    }
  });
});
