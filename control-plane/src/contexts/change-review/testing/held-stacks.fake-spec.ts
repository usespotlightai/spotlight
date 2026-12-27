import { ChangeStack } from '@change-review/domain/aggregates/change-stack.aggregate';
import { ChangeStackId } from '@change-review/domain/value-objects/change-stack-id.vo';
import {
  Diff,
  type DiffFile,
} from '@change-review/domain/value-objects/diff.vo';
import { StackFacts } from '@change-review/domain/value-objects/stack-facts.vo';
import { HunkId } from '@change-review/domain/value-objects/stack-ids';
import { StackOrigin } from '@change-review/domain/value-objects/stack-origin.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

const file = (path: string, line: string): DiffFile => ({
  path,
  previousPath: null,
  status: 'modified',
  binary: false,
  hunks: [
    {
      id: HunkId.of('h1'),
      oldStart: 1,
      oldLines: 1,
      newStart: 1,
      newLines: 1,
      patch: `@@ -1 +1 @@\n-before\n+${line}`,
    },
  ],
});

/** A task's stack of one hunk in `schema.ts`, held until someone looks, started `minute` minutes into the day. */
export const heldStack = (
  id: string,
  over: {
    line?: string;
    repository?: string;
    minute?: number;
    after?: readonly ChangeStack[];
    trial?: boolean;
  } = {},
): ChangeStack => {
  const diff = Diff.of([file('schema.ts', over.line ?? 'invitation table')]);

  return ChangeStack.startGeneration({
    id: ChangeStackId.of(id),
    origin: StackOrigin.run(RunId.of(`run-${id}`)),
    taskId: over.trial ? null : TaskId.of('task-1'),
    teamOfRun: over.trial ? TeamId.of('team-1') : null,
    trial: over.trial ?? false,
    checkouts: 1,
    workspaceId: WorkspaceId.of('workspace-1'),
    owner: 'acme',
    repository: over.repository ?? 'web',
    base: null,
    diff,
    facts: StackFacts.of({
      hunks: [
        {
          hunk: HunkId.of('h1'),
          path: 'schema.ts',
          fileClass: 'source',
          incidental: false,
          renamed: false,
          moved: false,
          linkable: false,
          defines: [],
          outside: [],
        },
      ],
      links: [],
      imports: [],
    }),
    request: null,
    taskStacks: over.after ?? [],
    now: new Date(Date.UTC(2026, 11, 3, 10, over.minute ?? 0)),
  });
};

/** `stack` drafted into one layer, as a session would. */
export const draftedStack = (stack: ChangeStack): ChangeStack =>
  stack.want().propose(
    [
      {
        kind: 'change',
        title: 'Invitations',
        intent: 'Let admins invite people',
        layers: [
          {
            title: 'Table',
            summary: 'The invitation table',
            dependsOn: [],
            hunks: [{ hunk: HunkId.of('h1') }],
            notes: [{ path: 'schema.ts', note: 'Why it changes' }],
            questions: [],
          },
        ],
      },
    ],
    new Date(Date.UTC(2026, 11, 3, 12)),
    { previous: null },
  );
