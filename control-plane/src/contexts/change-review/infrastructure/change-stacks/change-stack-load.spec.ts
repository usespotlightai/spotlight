import { ChangeStack } from '@change-review/domain/aggregates/change-stack.aggregate';
import { factsOf } from '@change-review/domain/services/diff-facts';
import { ChangeStackId } from '@change-review/domain/value-objects/change-stack-id.vo';
import { CheckRequest } from '@change-review/domain/value-objects/check-request.vo';
import type { Diff } from '@change-review/domain/value-objects/diff.vo';
import type { DraftedCohort } from '@change-review/domain/value-objects/stack-cohort.vo';
import { StackFacts } from '@change-review/domain/value-objects/stack-facts.vo';
import { HunkId } from '@change-review/domain/value-objects/stack-ids';
import { StackOrigin } from '@change-review/domain/value-objects/stack-origin.vo';
import { GitDiffReader } from '@change-review/infrastructure/change-stacks/git-diff.reader';
import { GitPatchWriter } from '@change-review/infrastructure/change-stacks/git-patch.writer';
import { PatternCodeReading } from '@change-review/infrastructure/change-stacks/pattern-code.reading';
import { TreeSitterSymbolIndexer } from '@change-review/infrastructure/change-stacks/tree-sitter/tree-sitter-symbol.indexer';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const MIB = 1024 * 1024;

// The limits of a diff, or a tenth of them where every change runs this. Set SPOTLIGHT_LOAD=full for all of it.
// oxlint-disable-next-line node/no-process-env -- a test has no config of the app
const FULL = process.env.SPOTLIGHT_LOAD === 'full';
const SHARE = FULL ? 1 : 10;
const HUNKS = 2_000 / SHARE;
const FILES = 500 / SHARE;
const LONG_FILE = 50_000 / SHARE;
const LAYERS = 100 / SHARE;
const DIFF_SIZE = (5 * MIB) / SHARE;

const COHORTS = 2;
const HUNKS_OF_LONG_FILE = HUNKS / 10;
const NOW = new Date('2026-12-26T10:00:00.000Z');

const CONTEXT = 8;
const WIDTH = 50;

const padded = (text: string): string => text.padEnd(WIDTH, ' .');

const wordsOf = (hunk: number, side: string, count: number): string[] =>
  Array.from({ length: count }, (_, at) =>
    padded(`  call(${side}, ${hunk}, ${at});`),
  );

// A hunk uses the code of the one before it, and every tenth hunk moves its old lines there.
const changeOf = (hunk: number, lines: number): string[] => {
  const uses = (hunk - 1) % (HUNKS / COHORTS) === 0 ? hunk : hunk - 1;
  const added =
    hunk % 10 === 2
      ? wordsOf(hunk - 1, 'before', lines)
      : wordsOf(hunk, 'after', lines);

  return [
    ...wordsOf(hunk, 'before', lines).map((line) => `-${line}`),
    `+export const made${hunk} = () => made${uses}();`,
    ...added.map((line) => `+${line}`),
  ];
};

const fileOf = (
  path: string,
  hunks: readonly number[],
  { context, changed }: { context: number; changed: number },
): string => {
  const gap = Array.from({ length: context }, () => ` ${padded('  same();')}`);
  const before = context + hunks.length * (context + changed);

  return [
    `diff --git a/${path} b/${path}`,
    `index ${'1'.repeat(40)}..${'2'.repeat(40)} 100644`,
    `--- a/${path}`,
    `+++ b/${path}`,
    `@@ -1,${before} +1,${before + hunks.length} @@`,
    ...gap,
    ...hunks.flatMap((hunk) => [...changeOf(hunk, changed), ...gap]),
    '',
  ].join('\n');
};

const diffText = (): string => {
  const all = Array.from({ length: HUNKS }, (_, at) => at + 1);
  const long = fileOf('src/long.ts', all.slice(0, HUNKS_OF_LONG_FILE), {
    context: Math.floor(LONG_FILE / HUNKS_OF_LONG_FILE) - 5,
    changed: 5,
  });
  const others = all.slice(HUNKS_OF_LONG_FILE);
  const room = (DIFF_SIZE - long.length) / others.length / (WIDTH + 2);
  const own = Array.from({ length: FILES - 1 }, (): number[] => []);

  for (const [at, hunk] of others.entries()) {
    own[Math.floor((at * own.length) / others.length)]?.push(hunk);
  }

  return (
    long +
    own
      .map((hunks, at) =>
        fileOf(`src/part${at}${at % 10 === 0 ? '.spec' : ''}.ts`, hunks, {
          context: CONTEXT,
          changed: Math.floor((room - CONTEXT) / 2),
        }),
      )
      .join('')
  );
};

const drafted = (diff: Diff): DraftedCohort[] => {
  const pathOf = new Map(
    diff.files.flatMap((file) =>
      file.hunks.map((each) => [each.id, file.path] as const),
    ),
  );
  const layers = LAYERS / COHORTS;
  const per = HUNKS / LAYERS;

  return Array.from({ length: COHORTS }, (_, cohort) => ({
    kind: 'change',
    title: `Cohort ${cohort}`,
    intent: 'One part of a large change',
    joinedBecause: 'One feature',
    layers: Array.from({ length: layers }, (_each, layer) => {
      const hunks = Array.from({ length: per }, (_hunk, at) =>
        HunkId.at((cohort * layers + layer) * per + at + 1),
      );
      const paths = new Set(hunks.flatMap((hunk) => pathOf.get(hunk) ?? []));

      return {
        title: `Layer ${layer}`,
        summary: 'One step',
        dependsOn: [],
        hunks: hunks.map((hunk) => ({ hunk })),
        notes: [...paths].map((path) => ({ path, note: 'Changes a part' })),
        questions: [],
      };
    }),
  }));
};

const RUNS = 3;
const LONGEST_BLOCK_MS = 200;
const LARGEST_ANSWER = (10 * MIB) / SHARE;

describe('A change stack at the limits of a diff', { timeout: 120_000 }, () => {
  it('blocks the server only shortly, and sends a small check', async ({
    annotate,
  }) => {
    const blockedMs: Record<string, number> = {};
    // Each part runs in one go, so the time it computes is the time it blocks. Its shortest run is the one other programs disturb least.
    const timed = <T>(part: string, work: () => T): T => {
      const runs = Array.from({ length: RUNS }, () => {
        const before = process.threadCpuUsage();
        const result = work();
        const { user, system } = process.threadCpuUsage(before);

        return { result, took: Math.round((user + system) / 1_000) };
      });

      blockedMs[part] = Math.min(...runs.map(({ took }) => took));
      return runs[0].result;
    };

    const text = diffText();
    const heapBefore = process.memoryUsage().heapUsed;
    const { diff, sources } = timed('read', () =>
      new GitDiffReader().read(text),
    );
    // The server indexes in a thread of its own, so this blocks nobody.
    const index = await new TreeSitterSymbolIndexer(60_000).index(sources);
    const facts = timed('facts', () =>
      StackFacts.of(factsOf(diff, new PatternCodeReading(), index)),
    );
    const begun = ChangeStack.startGeneration({
      id: ChangeStackId.of('stack_1'),
      origin: StackOrigin.run(RunId.of('run_1')),
      taskId: null,
      teamOfRun: TeamId.of('team_1'),
      trial: false,
      checkouts: 1,
      workspaceId: WorkspaceId.of('ws_1'),
      owner: 'acme',
      repository: null,
      base: null,
      diff,
      facts,
      request: CheckRequest.of('npm test', null),
      now: NOW,
    });
    const stack = timed('rules', () => begun.propose(drafted(diff), NOW));
    const steps = timed('steps', () => stack.checkSteps(stack.entries()));
    const answer = timed('answer', () =>
      JSON.stringify({ files: new GitPatchWriter().filesOf(diff), steps }),
    );
    const heapMib = (process.memoryUsage().heapUsed - heapBefore) / MIB;

    await annotate(
      JSON.stringify({
        diffMib: text.length / MIB,
        answerMib: answer.length / MIB,
        heapMib,
        blockedMs,
      }),
    );

    expect(diff.files).toHaveLength(FILES);
    expect(diff.hunks).toHaveLength(HUNKS);
    expect(steps).toHaveLength(LAYERS + 1);
    expect(answer.length).toBeLessThan(LARGEST_ANSWER);
    expect(
      Math.max(...Object.values(blockedMs)),
      JSON.stringify(blockedMs),
    ).toBeLessThan(LONGEST_BLOCK_MS);
  });

  it('reads a file with more lines than a call can have arguments', () => {
    const lines = 200_000;
    const text = [
      'diff --git a/long.txt b/long.txt',
      'new file mode 100644',
      '--- /dev/null',
      '+++ b/long.txt',
      `@@ -0,0 +1,${lines} @@`,
      ...Array.from({ length: lines }, () => '+x'),
      '',
    ].join('\n');

    const { sources } = new GitDiffReader().read(text);

    expect(sources[0]?.text.split('\n')).toHaveLength(lines);
  });
});
