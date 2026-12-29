import { PullRequestChanges } from '@change-review/application/services/pull-request-changes.service';
import { ChangeStack } from '@change-review/domain/aggregates/change-stack.aggregate';
import type { ChangeStackRepository } from '@change-review/domain/repositories/change-stack.repository';
import { ChangeStackId } from '@change-review/domain/value-objects/change-stack-id.vo';
import { commitSha as sha } from '@change-review/domain/value-objects/commit-sha.fake-spec';
import { Diff } from '@change-review/domain/value-objects/diff.vo';
import { Pusher } from '@change-review/domain/value-objects/pusher.vo';
import { StackFacts } from '@change-review/domain/value-objects/stack-facts.vo';
import { HunkId } from '@change-review/domain/value-objects/stack-ids';
import { StackOrigin } from '@change-review/domain/value-objects/stack-origin.vo';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-11-16T10:00:00.000Z');
const TASK = TaskId.of('task_1');

const diffOf = (line: string, binary = false) =>
  Diff.of([
    {
      path: 'retry.ts',
      previousPath: null,
      status: 'modified',
      binary,
      hunks: [
        {
          id: HunkId.of('h1'),
          oldStart: 1,
          oldLines: 1,
          newStart: 1,
          newLines: 1,
          patch: `@@ -1 +1 @@\n-once\n${line}`,
        },
      ],
    },
  ]);

interface Started {
  readonly minutes: number;
  readonly line?: string;
  readonly repository?: string;
  readonly binary?: boolean;
}

const started = (id: string, origin: StackOrigin, over: Started) => ({
  id: ChangeStackId.of(id),
  origin,
  taskId: TASK,
  teamOfRun: null,
  trial: false,
  checkouts: 1,
  workspaceId: WorkspaceId.of('ws_1'),
  owner: 'acme',
  repository: over.repository ?? 'widgets',
  base: null,
  request: null,
  now: new Date(NOW.getTime() + over.minutes * 60_000),
});

const stack = (id: string, origin: StackOrigin, over: Started) =>
  ChangeStack.startGeneration({
    ...started(id, origin, over),
    diff: diffOf(over.line ?? '+twice', over.binary),
    facts: StackFacts.of({ hunks: [], links: [], imports: [] }),
  });

const pushed = (head: string) => StackOrigin.push(sha(head), Pusher.of('ada'));

// Runs the fake knows made a change of their own; any other later run only read the branch.
const changesOf = (
  stacks: readonly ChangeStack[],
  changed: readonly string[] = [],
) =>
  new PullRequestChanges(
    partial<ChangeStackRepository>({
      ofRun: async (runId) =>
        stacks.filter((each) => StackOrigin.runOf(each.origin)?.equals(runId)),
      ofTask: async () => stacks,
      find: async (id) => stacks.find((each) => each.id.equals(id)) ?? null,
    }),
    {
      changedAmong: async (runs) =>
        new Set(
          runs
            .map((each) => each.value)
            .filter((each) => changed.includes(each)),
        ),
    },
  );

const RUN = RunId.of('run_1');

describe('PullRequestChanges', () => {
  it('pins the run’s newest shown change per repository when no person pushed (agents that edit through Bash leave no Edit hunks to fall back on)', async () => {
    const changes = changesOf([
      stack('cs_1', StackOrigin.run(RUN), { minutes: 0, line: '+first' }),
      stack('cs_2', StackOrigin.run(RUN), { minutes: 1, line: '+second' }),
      stack('cs_3', StackOrigin.run(RUN), {
        minutes: 1,
        line: '+docs',
        repository: 'docs',
      }),
      stack('cs_4', StackOrigin.run(RunId.of('run_other')), { minutes: 2 }),
    ]);

    expect(await changes.referenceStacks(RUN)).toEqual(['cs_3', 'cs_2']);
  });

  it('pins, per repository, the newest push after the run', async () => {
    const changes = changesOf([
      stack('cs_0', pushed('a'), { minutes: -5, line: '+before' }),
      stack('cs_1', StackOrigin.run(RUN), { minutes: 0 }),
      stack('cs_2', pushed('b'), { minutes: 1, line: '+fixed' }),
      stack('cs_3', pushed('c'), { minutes: 2, line: '+fixedAgain' }),
      stack('cs_4', pushed('d'), {
        minutes: 3,
        line: '+docs',
        repository: 'docs',
      }),
    ]);

    expect(await changesOf([]).referenceStacks(RUN)).toEqual([]);
    expect(await changes.referenceStacks(RUN)).toEqual(['cs_4', 'cs_3']);
    expect(await changes.changeOf(['cs_4', 'cs_3'])).toEqual([
      {
        repository: 'docs',
        path: 'retry.ts',
        index: 0,
        header: '@@ -1 +1 @@',
        lines: ['-once', '+docs'],
        pushed: true,
      },
      {
        repository: 'widgets',
        path: 'retry.ts',
        index: 0,
        header: '@@ -1 +1 @@',
        lines: ['-once', '+fixedAgain'],
        pushed: true,
      },
    ]);
  });

  it('leaves out a push made once a later run that changed work handed in its change, as a fix-up of that run', async () => {
    const changes = changesOf(
      [
        stack('cs_1', StackOrigin.run(RUN), { minutes: 0, line: '+own' }),
        stack('cs_2', StackOrigin.run(RUN), { minutes: 1, line: '+ownAgain' }),
        stack('cs_3', pushed('b'), { minutes: 2, line: '+fixed' }),
        stack('cs_4', StackOrigin.run(RunId.of('run_fixes')), { minutes: 3 }),
        stack('cs_5', pushed('c'), { minutes: 4, line: '+changelog' }),
      ],
      ['run_fixes'],
    );

    expect(await changes.referenceStacks(RUN)).toEqual(['cs_3']);
    expect(
      await changesOf(
        [
          stack('cs_1', StackOrigin.run(RUN), { minutes: 0, line: '+own' }),
          stack('cs_4', StackOrigin.run(RunId.of('run_fixes')), {
            minutes: 1,
          }),
          stack('cs_5', pushed('c'), { minutes: 2, line: '+changelog' }),
        ],
        ['run_fixes'],
      ).referenceStacks(RUN),
    ).toEqual(['cs_1']);
  });

  it('keeps a person’s push after a review that only read the branch as the fix of the run before it', async () => {
    const changes = changesOf([
      stack('cs_1', StackOrigin.run(RUN), { minutes: 0, line: '+own' }),
      stack('cs_2', StackOrigin.run(RunId.of('run_review')), { minutes: 1 }),
      stack('cs_3', pushed('b'), { minutes: 2, line: '+fixed' }),
    ]);

    expect(await changes.referenceStacks(RUN)).toEqual(['cs_3']);
  });

  it('keeps the run’s own change for a repository no one pushed to', async () => {
    const changes = changesOf([
      stack('cs_1', StackOrigin.run(RUN), { minutes: 0 }),
      stack('cs_2', StackOrigin.run(RUN), {
        minutes: 0,
        line: '+docsByAgent',
        repository: 'docs',
      }),
      stack('cs_3', pushed('b'), { minutes: 1, line: '+fixed' }),
    ]);

    expect(await changes.referenceStacks(RUN)).toEqual(['cs_3', 'cs_2']);
  });

  it('passes over a failed push for the push before it', async () => {
    const failed = stack('cs_3', pushed('c'), { minutes: 2 })
      .leaseJob(NOW)
      .stopUndrafted(NOW);

    expect(
      await changesOf([
        stack('cs_1', StackOrigin.run(RUN), { minutes: 0 }),
        stack('cs_2', pushed('b'), { minutes: 1 }),
        failed,
      ]).referenceStacks(RUN),
    ).toEqual(['cs_2']);
  });

  it('pins no change where the push people accepted was too large to stack', async () => {
    const tooLarge = ChangeStack.tooLarge(
      started('cs_3', pushed('c'), { minutes: 2 }),
    );

    expect(
      await changesOf([
        stack('cs_1', StackOrigin.run(RUN), { minutes: 0 }),
        stack('cs_2', pushed('b'), { minutes: 1 }),
        tooLarge,
      ]).referenceStacks(RUN),
    ).toEqual([]);
  });

  it('pins the run’s own change when no one pushed after the run, leaves binary files out, and reads nothing once a pinned stack is gone', async () => {
    const run = stack('cs_1', StackOrigin.run(RUN), { minutes: 0 });
    const changes = changesOf([
      run,
      stack('cs_2', pushed('b'), { minutes: 1, binary: true }),
    ]);

    expect(
      await changesOf([
        stack('cs_0', pushed('a'), { minutes: -5 }),
        run,
      ]).referenceStacks(RUN),
    ).toEqual(['cs_1']);
    expect(
      (await changes.changeOf(['cs_1']))?.every((each) => !each.pushed),
    ).toBe(true);
    expect(await changes.changeOf(['cs_2'])).toEqual([]);
    expect(await changes.changeOf(['cs_2', 'cs_gone'])).toBeNull();
  });
});
