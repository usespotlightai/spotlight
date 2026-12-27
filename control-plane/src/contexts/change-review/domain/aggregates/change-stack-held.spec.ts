import { ChangeStack } from '@change-review/domain/aggregates/change-stack.aggregate';
import { ChangeStackTooLarge } from '@change-review/domain/events/change-stack-too-large.event';
import { InvalidChangeStackError } from '@change-review/domain/exceptions/invalid-change-stack.error';
import { ChangeStackId } from '@change-review/domain/value-objects/change-stack-id.vo';
import {
  Diff,
  type DiffFile,
} from '@change-review/domain/value-objects/diff.vo';
import type { ProposedLayer } from '@change-review/domain/value-objects/stack-cohort.vo';
import { StackFacts } from '@change-review/domain/value-objects/stack-facts.vo';
import { HunkId } from '@change-review/domain/value-objects/stack-ids';
import { StackOrigin } from '@change-review/domain/value-objects/stack-origin.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-12-03T10:00:00Z');
const LATER = new Date('2026-12-03T11:00:00Z');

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

const placed = (diff: Diff) =>
  StackFacts.of({
    hunks: diff.files.flatMap((each) =>
      each.hunks.map((hunk) => ({
        hunk: hunk.id,
        path: each.path,
        fileClass: 'source' as const,
        incidental: false,
        renamed: false,
        moved: false,
        linkable: false,
        defines: [],
        outside: [],
      })),
    ),
    links: [],
    imports: [],
  });

const DIFF = Diff.of([
  file('h1', 'schema.ts', 'invitation table'),
  file('h2', 'invite.api.ts', 'POST /invitations'),
]);

const OTHER = Diff.of([
  file('h1', 'schema.ts', 'invitation table'),
  file('h2', 'invite.api.ts', 'POST /invitations, 409 for members'),
]);

const started = (
  id: string,
  over: {
    diff?: Diff;
    taskId?: TaskId | null;
    trial?: boolean;
    facts?: StackFacts;
    repository?: string;
  } = {},
) => {
  const diff = over.diff ?? DIFF;
  const taskId = over.taskId === undefined ? TaskId.of('task-1') : over.taskId;

  return ChangeStack.startGeneration({
    id: ChangeStackId.of(id),
    origin: StackOrigin.run(RunId.of(`run-${id}`)),
    taskId,
    teamOfRun: taskId ? null : TeamId.of('team-1'),
    trial: over.trial ?? false,
    checkouts: 1,
    workspaceId: WorkspaceId.of('workspace-1'),
    owner: 'acme',
    repository: over.repository ?? 'web',
    base: null,
    diff,
    facts: over.facts ?? placed(diff),
    request: null,
    now: NOW,
  });
};

const layer = (title: string, hunks: string[]): ProposedLayer => ({
  title,
  summary: `${title}, in more words`,
  dependsOn: [],
  hunks: hunks.map((each) => ({ hunk: HunkId.of(each) })),
  notes: hunks.map((each) => ({
    path: DIFF.fileOf(HunkId.of(each))?.path ?? each,
    note: 'Why it changes',
  })),
  questions: [],
});

const drafted = (id: string, diff = DIFF) =>
  started(id, { diff })
    .want()
    .propose(
      [
        {
          kind: 'change',
          title: 'Team invitations',
          intent: 'Let admins invite people',
          layers: [layer('Model', ['h1']), layer('API', ['h2'])],
        },
      ],
      NOW,
    );

describe('ChangeStack held until someone looks', () => {
  it('holds a task’s stack that needs a session, and says so', () => {
    const stack = started('stack-1');

    expect(stack.held).toBe(true);
    expect(stack.hasPendingJob).toBe(false);
    expect(stack.pullEvents().map((each) => each.kind)).toEqual([
      'change-stack.held',
    ]);
    expect(() => stack.leaseJob(NOW)).toThrow(InvalidChangeStackError);
  });

  it('drafts a trial’s or a team’s stack at once, and one that needs no session', () => {
    expect(started('trial', { taskId: null, trial: true }).held).toBe(false);
    expect(started('team', { taskId: null }).held).toBe(false);
    expect(
      started('plain', {
        facts: StackFacts.of({ hunks: [], links: [], imports: [] }),
      }).held,
    ).toBe(false);
  });

  it('becomes due once wanted, and wanting it again changes nothing', () => {
    const wanted = started('stack-1').want();

    expect(wanted.held).toBe(false);
    expect(wanted.hasPendingJob).toBe(true);
    expect(wanted.want()).toBe(wanted);
    expect(wanted.leaseJob(NOW).job.attempts).toBe(1);
  });

  it('is no longer held once drafted or stopped', () => {
    expect(drafted('stack-1').held).toBe(false);
    expect(started('stack-2').stopUndrafted(LATER).held).toBe(false);
  });

  describe('copied from a ready stack of the same change', () => {
    it('takes its layers without a session', () => {
      const twin = drafted('stack-1');
      const copied = started('stack-2')
        .want()
        .copiedFrom(twin, LATER, { previous: null });

      expect(copied?.state).toBe('ready');
      expect(
        copied?.cohorts.flatMap((each) => each.layers.map((l) => l.title)),
      ).toEqual(['Model', 'API']);
      expect(copied?.pullEvents().map((each) => each.kind)).toContain(
        'change-stack.completed',
      );
    });

    it('takes nothing from a stack of another change, repository or task, or one not ready', () => {
      const held = started('stack-2').want();

      expect(
        held.copiedFrom(drafted('other', OTHER), LATER, { previous: null }),
      ).toBeNull();
      expect(
        held.copiedFrom(started('generating'), LATER, { previous: null }),
      ).toBeNull();
      expect(
        started('api', { repository: 'api' })
          .want()
          .copiedFrom(drafted('stack-1'), LATER, { previous: null }),
      ).toBeNull();
      expect(
        started('elsewhere', { taskId: TaskId.of('task-2') })
          .want()
          .copiedFrom(drafted('stack-1'), LATER, { previous: null }),
      ).toBeNull();
    });

    it('is not the same change as itself', () => {
      const stack = started('stack-1');

      expect(stack.sameChangeAs(stack)).toBe(false);
      expect(stack.sameChangeAs(started('stack-2'))).toBe(true);
      expect(stack.sameChangeAs(started('stack-3', { diff: OTHER }))).toBe(
        false,
      );
    });
  });

  describe('of a change nobody read', () => {
    const input = {
      id: ChangeStackId.of('stack-1'),
      origin: StackOrigin.run(RunId.of('run-1')),
      taskId: TaskId.of('task-1'),
      teamOfRun: null,
      trial: false,
      checkouts: 1,
      workspaceId: WorkspaceId.of('workspace-1'),
      owner: 'acme',
      repository: 'web',
      base: null,
      request: null,
      now: NOW,
    };

    it('is never drafted', () => {
      expect(() =>
        ChangeStack.startGeneration({
          ...input,
          diff: Diff.unread(),
          facts: StackFacts.none(),
        }),
      ).toThrow(InvalidChangeStackError);
    });

    it('fails as too large, and says so', () => {
      const stack = ChangeStack.tooLarge(input);

      expect(stack.failure).toBe('too-large');
      expect(stack.pullEvents()).toEqual([
        new ChangeStackTooLarge(
          input.id,
          RunId.of('run-1'),
          input.taskId,
          false,
        ),
      ]);
    });
  });
});
