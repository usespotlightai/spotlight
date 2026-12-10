import { DIGEST_LIMITS } from '@maintenance/domain/aggregates/run-digest.aggregate';
import {
  changesFiles,
  earlyReadsOf,
  readTargetOf,
} from '@maintenance/domain/services/early-reads';
import { isGuidance } from '@maintenance/domain/services/team-guidance';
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
    journalStep: seconds,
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

  it('counts an edit, a delete or a move outside the workspace as no change', () => {
    expect(changesFiles(call({ kind: 'edit', paths: ['/tmp/notes.md'] }))).toBe(
      false,
    );
    expect(
      changesFiles(
        call({
          kind: 'edit',
          paths: ['/tmp/notes.md', '/workspace/repo/a.ts'],
        }),
      ),
    ).toBe(true);
  });

  it('counts a shell command that changes the content of the workspace', () => {
    for (const command of [
      'git commit -m "fix"',
      'git -C repo commit -am wip',
      'git apply fix.patch',
      'git am 0001-fix.patch',
      'git cherry-pick abc123',
      'git merge main',
      'git pull --rebase',
      'git rebase main',
      'git reset --hard HEAD~1',
      'git restore src/app.ts',
      'git checkout -- src/app.ts',
      'git rm src/old.ts',
      'git mv a.ts b.ts',
      'rm -rf dist',
      'mv a.ts b.ts',
      'touch src/new.ts',
      'chmod +x scripts/run.sh',
      'cp /tmp/fixed.ts src/app.ts',
      'ln -s ../shared src/shared',
      "sed -i 's/a/b/' src/app.ts",
      "sed -i '' 's/a b|c/d/' src/app.ts",
      "sed -e 's/a/b/' -i src/app.ts",
      "perl -pi -e 's/a/b/' x",
      'echo hi > notes.md',
      'cat <<EOF >> notes.md',
      'npm test | tee out.log',
      'echo x > /workspace/task-1/repo/a.ts',
      'patch -p1 < fix.patch',
      'apply_patch fix.patch',
      'truncate -s 0 src/log.txt',
      'chmod -x scripts/run.sh',
      'chmod u+w,go-w src/app.ts',
      'chmod --reference=ref.sh scripts/run.sh',
      'cat <<<word\nrm -rf src',
      'npm test \\\n  && rm -rf dist',
      "perl -0pi -e 's/a/b/' src/app.ts",
      "sed --expression='s/a/b/' -i src/app.ts",
      'sed -i.bak s/a/b/ src/app.ts',
      "sed -Ei 's/a+/b/' src/app.ts",
      "sed -niE 's/a/b/p' src/app.ts",
      'npm test &> out.log',
      'git status\nrm -rf src',
      'npm test & rm -rf src',
      'cd /tmp && cd /workspace/repo && rm -rf dist',
      "cat <<'EOF' > notes.md\nhello\nEOF",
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
      'echo "a > b" | grep a',
      "python3 - <<'EOF'\nif a > b:\n    pass\nEOF",
      'node <<EOF\nconst ok = a > b && c\nEOF',
      'npm test 2>&1 &',
    ]) {
      expect({ command, changes: changesFiles(shell(command)) }).toEqual({
        command,
        changes: false,
      });
    }
  });

  it('counts a branch switch, a stash, staging and a change outside the workspace as no change', () => {
    for (const command of [
      'git checkout -b fix',
      'cd repo && git checkout -b fix',
      'git checkout main',
      'git switch -c fix',
      'git stash',
      'git stash pop',
      'git add .',
      'git reset HEAD~1',
      'git -C /tmp/scratch commit -m wip',
      'mkdir -p src/new',
      'mkdir -p /tmp/x',
      'touch /tmp/ready',
      'chmod +x /tmp/run.sh',
      'cp src/app.ts /tmp/app.ts',
      'rm -rf /tmp/build',
      'echo hi > /tmp/out.txt',
      'npm test > ~/out.log',
      'npm test > $TMPDIR/out.log',
      'echo x > ../outside.txt',
      'npm test | tee /tmp/test.log',
      "sed -i 's/a/b/' /tmp/x.conf",
      "sed -i 's/a/b/'",
      'cd /tmp && rm -rf build',
      'cd /tmp/x && echo hi > out.txt',
      'cd ~ && touch ready',
      "perl -Ilib -e 'print 1' src/app.ts",
      'cp /tmp/a \\\n  /tmp/b',
      'cat <<<word',
      "perl -MList::Util -e 'print 1' src/app.ts",
    ]) {
      expect({ command, changes: changesFiles(shell(command)) }).toEqual({
        command,
        changes: false,
      });
    }
  });
});

describe('guidance the team already keeps', () => {
  it('knows the agent instruction files, the memory folder and skill files', () => {
    for (const target of [
      'AGENTS.md',
      'repo/AGENTS.md',
      'repo/CLAUDE.md',
      'CLAUDE.local.md',
      'repo/packages/api/AGENTS.md',
      'GEMINI.md',
      '.github/copilot-instructions.md',
      'repo/.cursorrules',
      '.cursor/rules/style.mdc',
      '.spotlight/memory/delivery/implementation/api-retries.md',
      '.spotlight/skills/spotlight-handover/SKILL.md',
      '.claude/skills/grafana/SKILL.md',
      'repo/.claude/skills/our-migrations/examples/add-column.md',
      '.agents/skills/triage/SKILL.md',
      '.github/instructions/api.instructions.md',
      'repo/.claude',
    ]) {
      expect({ target, guidance: isGuidance(target) }).toEqual({
        target,
        guidance: true,
      });
    }
  });

  it('knows other files as no guidance', () => {
    for (const target of [
      'repo/src/app.ts',
      'README.md',
      'repo/docs/agents.md',
      'repo/src/claude/client.ts',
      'docs/skills/notes.md',
    ]) {
      expect({ target, guidance: isGuidance(target) }).toEqual({
        target,
        guidance: false,
      });
    }
  });

  it('leaves guidance out of the early reads', () => {
    const early = earlyReadsOf(
      attempt([
        read('/workspace/task-1/repo/AGENTS.md', 1),
        read('/workspace/task-1/.spotlight/memory/uploads-retry.md', 2),
        read('/workspace/.claude/skills/grafana/SKILL.md', 3),
        read('/workspace/task-1/repo/src/app.ts', 4),
      ]),
    );

    expect(early.reads.map((each) => each.target)).toEqual(['repo/src/app.ts']);
    expect(early.calls).toBe(4);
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

  it('keeps the reads and searches an agent makes through the shell, with the key a Read or a Grep of the same file or text has', () => {
    const early = earlyReadsOf(
      attempt([
        shell(
          'cd /workspace/qa-tidepool && grep -rn "statusSchema" api/src | head',
          1,
        ),
        shell('cat docs/WRITING.md; echo ----; cat docs/glossary/README.md', 2),
        read('/workspace/qa-tidepool/docs/WRITING.md', 3),
        search('statusSchema', 4),
        shell('sed -n 1,80p api/src/app.ts', 5),
        edit(6),
      ]),
    );

    expect(early.reads).toEqual([
      {
        kind: 'search',
        tool: 'grep',
        target: 'statusSchema',
        calls: 2,
        firstStep: 1,
      },
      {
        kind: 'read',
        tool: 'Bash',
        target: 'qa-tidepool/docs/WRITING.md',
        calls: 2,
        firstStep: 2,
      },
      {
        kind: 'read',
        tool: 'Bash',
        target: 'qa-tidepool/docs/glossary/README.md',
        calls: 1,
        firstStep: 2,
      },
      {
        kind: 'read',
        tool: 'Bash',
        target: 'qa-tidepool/api/src/app.ts',
        calls: 1,
        firstStep: 5,
      },
    ]);
    expect(early.calls).toBe(5);
  });

  it('reads a relative path from the workspace until the agent changes folder, and from nowhere once it leaves for a folder it cannot tell', () => {
    const targets = (commands: readonly string[]): string[] =>
      earlyReadsOf(
        attempt(commands.map((each, index) => shell(each, index))),
      ).reads.map((each) => each.target);

    expect(targets(['cat qa-tidepool/README.md'])).toEqual([
      'qa-tidepool/README.md',
    ]);
    expect(
      targets([
        'cd /workspace/qa-tidepool',
        'cat README.md',
        'cd ~',
        'cat x.md',
      ]),
    ).toEqual(['qa-tidepool/README.md']);
    expect(targets(['cd /workspace/task-abc/repo', 'head src/app.ts'])).toEqual(
      ['repo/src/app.ts'],
    );
  });

  it('reads from no folder after a failed call that changes folder, and from the same folder after one that does not', () => {
    const early = earlyReadsOf(
      attempt([
        shell('cd /workspace/repo', 1),
        call({ ...shell('cd missing && cat x.md', 2), failed: true }),
        shell('cat src/a.ts', 3),
        shell('cd /workspace/repo', 4),
        call({ ...shell('cat src/missing.ts', 5), failed: true }),
        shell('cat src/b.ts', 6),
      ]),
    );

    expect(early.reads.map((each) => each.target)).toEqual(['repo/src/b.ts']);
  });

  it('counts a shell command that reads and writes as the first change, and none of its reads', () => {
    const early = earlyReadsOf(
      attempt([
        shell('cd /workspace/repo && cat src/a.ts', 1),
        shell('cat src/b.ts && sed -i s/a/b/ src/a.ts', 2),
        shell('cat src/c.ts', 3),
      ]),
    );

    expect(early.reads.map((each) => each.target)).toEqual(['repo/src/a.ts']);
    expect(early.changed).toBe(true);
    expect(early.calls).toBe(1);
  });

  it('leaves out team guidance, failed shell calls and the commands that only look like reads', () => {
    const early = earlyReadsOf(
      attempt([
        shell(
          'cd /workspace/repo && cat CLAUDE.md .spotlight/assist/diff.md',
          1,
        ),
        call({ ...shell('cat src/missing.ts', 2), failed: true }),
        shell('git status', 3),
        shell('npm test', 4),
        shell('echo "cat src/a.ts"', 5),
        shell(
          'cd /workspace/repo && for i in 1 2 3 4; do out=$(bash scripts/docs-lint.sh 2>&1); done',
          6,
        ),
      ]),
    );

    expect(early.reads).toEqual([]);
    expect(early.calls).toBe(6);
    expect(early.changed).toBe(false);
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
      command: fc.constantFrom(
        'cat a.ts',
        'npm test',
        'ls',
        'cd /workspace/repo && grep -rn foo src | head',
        'cd ~',
        'sed -n 1,5p b.ts; cat c.ts',
      ),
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
