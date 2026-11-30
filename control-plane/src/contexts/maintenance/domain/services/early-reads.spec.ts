import { DIGEST_LIMITS } from '@maintenance/domain/aggregates/run-digest.aggregate';
import {
  changesFiles,
  earlyReadsOf,
  readTargetOf,
} from '@maintenance/domain/services/early-reads';
import type {
  TrailAttempt,
  TrailCall,
  TrailSpend,
} from '@maintenance/domain/value-objects/run-trail';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-11-30T12:00:00.000Z');

const at = (seconds: number): Date => new Date(NOW.getTime() + seconds * 1000);

const call = (change: Partial<TrailCall> = {}): TrailCall => ({
  step: 0,
  journalStep: 0,
  subagentId: null,
  server: null,
  tool: 'Read',
  kind: 'read',
  title: 'Read',
  paths: [],
  input: null,
  inputCut: false,
  output: null,
  failed: false,
  startedAt: at(0),
  ...change,
});

const read = (path: string, seconds = 0): TrailCall =>
  call({ paths: [path], startedAt: at(seconds), journalStep: seconds });

const search = (pattern: string, seconds = 0): TrailCall =>
  call({
    tool: 'Grep',
    kind: 'search',
    title: 'Grep',
    input: JSON.stringify({ pattern, path: '/workspace/repo' }),
    startedAt: at(seconds),
    journalStep: seconds,
  });

const shell = (command: string, seconds = 0): TrailCall =>
  call({
    tool: 'Bash',
    kind: 'execute',
    title: command,
    input: JSON.stringify({ command }),
    startedAt: at(seconds),
  });

const edit = (seconds = 0): TrailCall =>
  call({
    tool: 'Edit',
    kind: 'edit',
    title: 'Edit',
    paths: ['/workspace/repo/src/app.ts'],
    startedAt: at(seconds),
  });

const spent = (
  seconds: number,
  amount: number | null,
  session = 'root',
): TrailSpend => ({
  at: at(seconds),
  session,
  subagentId: session === 'root' ? null : session,
  cost: amount === null ? null : { amount, currency: 'USD' },
});

const attempt = (
  calls: readonly TrailCall[],
  spending: readonly TrailSpend[] = [],
): TrailAttempt => ({ steps: calls.length, calls, spending, timing: null });

describe('what counts as a change', () => {
  it('counts an edit, a delete and a move call', () => {
    for (const kind of ['edit', 'delete', 'move']) {
      expect(changesFiles(call({ kind }))).toBe(true);
    }
  });

  it('counts an edit that failed as no change', () => {
    expect(changesFiles(call({ kind: 'edit', failed: true }))).toBe(false);
    expect(changesFiles(shell('rm -rf dist'))).toBe(true);
    expect(changesFiles({ ...shell('rm -rf dist'), failed: true })).toBe(false);
  });

  it('counts a read, a search, a fetch and a call of no kind as no change', () => {
    for (const kind of ['read', 'search', 'fetch', 'think', null]) {
      expect(changesFiles(call({ kind }))).toBe(false);
    }
  });

  it('counts a shell command that writes, moves or removes files, or commits', () => {
    for (const command of [
      'git commit -m "fix"',
      'git -C repo add .',
      'git apply fix.patch',
      'rm -rf dist',
      'mv a.ts b.ts',
      'mkdir -p src/new',
      'touch src/new.ts',
      "sed -i 's/a/b/' src/app.ts",
      "perl -pi -e 's/a/b/' x",
      'echo hi > notes.md',
      'cat <<EOF >> notes.md',
      'npm test | tee out.log',
      'cd repo && git checkout -b fix',
    ]) {
      expect({ command, changes: changesFiles(shell(command)) }).toEqual({
        command,
        changes: true,
      });
    }
  });

  it('counts a shell command that only reads, lists, tests or throws its output away as no change', () => {
    for (const command of [
      'git status',
      'git diff HEAD~1',
      'git log --oneline -5',
      'cat src/app.ts',
      "sed -n '1,40p' src/app.ts",
      'ls -la 2>/dev/null',
      'npm test 2>&1 | head -40',
      'rg "createRoute" src',
      'node -e "const f = (x) => x"',
      'grep -- "->" src/app.ts',
      "jq '.[] | select(.n > 1)' a.json",
      "awk '$3 > 10' f",
      'git stash list',
      'git -C repo status',
      'git log --format=%s -- src/rm.ts',
    ]) {
      expect({ command, changes: changesFiles(shell(command)) }).toEqual({
        command,
        changes: false,
      });
    }
  });
});

describe('the target of a read', () => {
  it('reads a path from the repository root, whatever the workspace or task folder', () => {
    expect(readTargetOf('/workspace/repo/src/app.ts')).toBe('repo/src/app.ts');
    expect(readTargetOf('/workspace/task-abc123/repo/src/app.ts')).toBe(
      'repo/src/app.ts',
    );
    expect(readTargetOf('/workspace/repo/src/task-queue/index.ts')).toBe(
      'repo/src/task-queue/index.ts',
    );
    expect(readTargetOf('/workspace/task-abc/repo/src/task-list/a.ts')).toBe(
      'repo/src/task-list/a.ts',
    );
    expect(readTargetOf('./src/app.ts')).toBe('src/app.ts');
    expect(readTargetOf('task-queue/index.ts')).toBe('task-queue/index.ts');
    expect(readTargetOf('./task-queue/index.ts')).toBe('task-queue/index.ts');
    expect(readTargetOf('  ')).toBeNull();
  });

  it('cuts a long path to the limit', () => {
    expect(readTargetOf(`/workspace/${'a'.repeat(400)}`)).toHaveLength(
      DIGEST_LIMITS.readTarget,
    );
  });
});

describe('the early reads of a run attempt', () => {
  it('keeps the reads and searches of the root agent before its first change, with the calls they took', () => {
    const early = earlyReadsOf(
      attempt([
        read('/workspace/repo/src/app.ts', 1),
        search('createRoute', 2),
        read('/workspace/repo/src/app.ts', 3),
        shell('npm test', 4),
        edit(5),
        read('/workspace/repo/src/later.ts', 6),
      ]),
    );

    expect(early.reads).toEqual([
      {
        kind: 'read',
        tool: 'Read',
        target: 'repo/src/app.ts',
        calls: 2,
        firstStep: 1,
      },
      {
        kind: 'search',
        tool: 'Grep',
        target: 'createRoute',
        calls: 1,
        firstStep: 2,
      },
    ]);
    expect(early.calls).toBe(4);
    expect(early.droppedReads).toBe(0);
    expect(early.changed).toBe(true);
  });

  it('ends the early part at a changing shell command too', () => {
    const early = earlyReadsOf(
      attempt([
        read('/workspace/repo/a.ts', 1),
        shell('git commit -am wip', 2),
        read('/workspace/repo/b.ts', 3),
      ]),
    );

    expect(early.reads.map((each) => each.target)).toEqual(['repo/a.ts']);
    expect(early.calls).toBe(1);
  });

  it('keeps every root read when the attempt changes nothing', () => {
    const early = earlyReadsOf(
      attempt([
        read('/workspace/repo/a.ts', 1),
        read('/workspace/repo/b.ts', 2),
      ]),
    );

    expect(early.reads).toHaveLength(2);
    expect(early.calls).toBe(2);
    expect(early.changed).toBe(false);
  });

  it('leaves out the calls of subagents and the reads that failed', () => {
    const early = earlyReadsOf(
      attempt([
        call({ ...read('/workspace/repo/sub.ts'), subagentId: 'child_1' }),
        call({ ...read('/workspace/repo/missing.ts'), failed: true }),
        read('/workspace/repo/a.ts', 2),
        call({ ...edit(3), subagentId: 'child_1' }),
        read('/workspace/repo/b.ts', 4),
      ]),
    );

    expect(early.reads.map((each) => each.target)).toEqual([
      'repo/a.ts',
      'repo/b.ts',
    ]);
    expect(early.calls).toBe(3);
  });

  it('reads the path from the input when the call names no location, and counts every file of a call', () => {
    const early = earlyReadsOf(
      attempt([
        call({
          input: JSON.stringify({ file_path: '/workspace/repo/README.md' }),
        }),
        call({ paths: ['/workspace/repo/a.ts', '/workspace/repo/b.ts'] }),
        call({ input: JSON.stringify({ limit: 10 }) }),
      ]),
    );

    expect(early.reads.map((each) => each.target)).toEqual([
      'repo/README.md',
      'repo/a.ts',
      'repo/b.ts',
    ]);
    expect(early.calls).toBe(3);
  });

  it('keys a search by its tool and its query with steady spaces, and keeps a read and a search of the same text apart', () => {
    const early = earlyReadsOf(
      attempt([
        search('create  Route'),
        search('create Route'),
        call({
          tool: 'Glob',
          kind: 'search',
          input: JSON.stringify({ pattern: 'create Route' }),
        }),
        read('create Route'),
      ]),
    );

    expect(early.reads).toEqual([
      {
        kind: 'search',
        tool: 'Grep',
        target: 'create Route',
        calls: 2,
        firstStep: 0,
      },
      {
        kind: 'search',
        tool: 'Glob',
        target: 'create Route',
        calls: 1,
        firstStep: 0,
      },
      {
        kind: 'read',
        tool: 'Read',
        target: 'create Route',
        calls: 1,
        firstStep: 0,
      },
    ]);
  });

  it('adds up what the root sessions spent until the first change, and all of it when nothing changes', () => {
    const calls = [read('/workspace/repo/a.ts', 1), edit(10)];

    expect(
      earlyReadsOf(
        attempt(calls, [
          spent(5, 0.2),
          spent(8, 0.3),
          spent(9, 0.5, 'child_1'),
          spent(20, 0.9),
        ]),
      ).cost,
    ).toEqual({ amount: 0.3, currency: 'USD' });
    expect(
      earlyReadsOf(attempt([read('/workspace/repo/a.ts', 1)], [spent(20, 0.9)]))
        .cost,
    ).toEqual({ amount: 0.9, currency: 'USD' });
  });

  it('knows no cost when a reading has none, when nothing was spent yet, or when the change has no time', () => {
    expect(earlyReadsOf(attempt([edit(10)], [spent(5, null)])).cost).toBeNull();
    expect(earlyReadsOf(attempt([edit(10)], [spent(20, 0.4)])).cost).toBeNull();
    expect(
      earlyReadsOf(
        attempt(
          [call({ ...edit(), startedAt: new Date(Number.NaN) })],
          [spent(1, 0.4)],
        ),
      ).cost,
    ).toBeNull();
  });

  it('keeps the first reads up to the cap, counts later calls of a kept read, and counts the reads it drops', () => {
    const many = Array.from({ length: DIGEST_LIMITS.earlyReads + 5 }, (_, n) =>
      read(`/workspace/repo/file-${n}.ts`, n),
    );
    const early = earlyReadsOf(
      attempt([...many, read('/workspace/repo/file-0.ts', 100)]),
    );

    expect(early.reads).toHaveLength(DIGEST_LIMITS.earlyReads);
    expect(early.droppedReads).toBe(5);
    expect(early.reads[0]?.calls).toBe(2);
    expect(early.calls).toBe(many.length + 1);
  });

  it('never changes for anything the agent does after its first change, and never counts a read in more calls than it made', () => {
    const drawnCall = fc.record({
      kind: fc.constantFrom('read', 'search', 'execute', 'fetch', null),
      path: fc.constantFrom('/workspace/a.ts', '/workspace/b.ts', './c.ts'),
      command: fc.constantFrom('cat a.ts', 'npm test', 'ls'),
      pattern: fc.constantFrom('foo', 'bar'),
      subagentId: fc.constantFrom(null, 'child_1'),
      failed: fc.boolean(),
    });
    const toCall = (
      drawn: {
        kind: string | null;
        path: string;
        command: string;
        pattern: string;
        subagentId: string | null;
        failed: boolean;
      },
      index: number,
    ): TrailCall =>
      call({
        kind: drawn.kind,
        tool: drawn.kind === 'search' ? 'Grep' : 'Read',
        paths: drawn.kind === 'read' ? [drawn.path] : [],
        input: JSON.stringify(
          drawn.kind === 'execute'
            ? { command: drawn.command }
            : { pattern: drawn.pattern },
        ),
        subagentId: drawn.subagentId,
        failed: drawn.failed,
        startedAt: at(index),
      });

    fc.assert(
      fc.property(
        fc.array(drawnCall, { maxLength: 40 }),
        fc.array(drawnCall, { maxLength: 10 }),
        (before, after) => {
          const head = before.map(toCall);
          const tail = after.map((each, n) => toCall(each, 1_000 + n));
          const early = earlyReadsOf(attempt([...head, edit(500)]));

          expect(earlyReadsOf(attempt([...head, edit(500), ...tail]))).toEqual(
            early,
          );
          expect(early.calls).toBe(
            head.filter((each) => each.subagentId === null).length,
          );
          expect(early.reads.every((each) => each.calls <= early.calls)).toBe(
            true,
          );
          expect(early.reads.length).toBeLessThanOrEqual(
            DIGEST_LIMITS.earlyReads,
          );
        },
      ),
    );
  });
});
