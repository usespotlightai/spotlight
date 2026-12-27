import { ChangeStack } from '@change-review/domain/aggregates/change-stack.aggregate';
import { InvalidChangeStackError } from '@change-review/domain/exceptions/invalid-change-stack.error';
import { NoStackOwnerError } from '@change-review/domain/exceptions/no-stack-owner.error';
import { NoStackWithoutCheckoutsError } from '@change-review/domain/exceptions/no-stack-without-checkouts.error';
import { QuestionChangedError } from '@change-review/domain/exceptions/question-changed.error';
import { UnknownQuestionError } from '@change-review/domain/exceptions/unknown-question.error';
import type { HunkLink } from '@change-review/domain/services/diff-facts';
import { ChangeStackId } from '@change-review/domain/value-objects/change-stack-id.vo';
import { commitSha } from '@change-review/domain/value-objects/commit-sha.fake-spec';
import {
  Diff,
  type DiffFile,
} from '@change-review/domain/value-objects/diff.vo';
import { DraftingRound } from '@change-review/domain/value-objects/drafting-round.vo';
import { Pusher } from '@change-review/domain/value-objects/pusher.vo';
import { RepositoryName } from '@change-review/domain/value-objects/repository-name.vo';
import { SessionFailure } from '@change-review/domain/value-objects/session-failure.vo';
import { StackCheckId } from '@change-review/domain/value-objects/stack-check-id.vo';
import { WHOLE_STEP } from '@change-review/domain/value-objects/stack-check.vo';
import type {
  DraftedCohort,
  ProposedCohort,
  ProposedLayer,
} from '@change-review/domain/value-objects/stack-cohort.vo';
import { StackFacts } from '@change-review/domain/value-objects/stack-facts.vo';
import {
  HunkId,
  LayerId,
  QuestionId,
} from '@change-review/domain/value-objects/stack-ids';
import { StackOrigin } from '@change-review/domain/value-objects/stack-origin.vo';
import { StackProblem } from '@change-review/domain/value-objects/stack-problem.vo';
import { optionalItems } from '@change-review/testing/optional-items.fake-spec';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { ModelUsage } from '@shared-kernel/domain/value-objects/model-usage.vo';
import {
  JOB_BACKOFF_MS,
  JOB_LEASE_MS,
  MAX_JOB_ATTEMPTS,
  PendingJob,
  WAIT_MS,
} from '@shared-kernel/domain/value-objects/pending-job.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const hunk = (id: string, path: string, line: string): DiffFile => ({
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

const DIFF = Diff.of([
  hunk('h1', 'schema.ts', 'invitation table'),
  hunk('h2', 'invite.api.ts', 'POST /invitations'),
  hunk('h3', 'Invite.tsx', 'invite form'),
]);

const NOW = new Date('2026-09-16T10:00:00Z');

const generating = (
  facts = StackFacts.of({ hunks: [], links: [], imports: [] }),
  trial = false,
  checkouts = 1,
) =>
  ChangeStack.startGeneration({
    id: ChangeStackId.of('stack-1'),
    origin: StackOrigin.run(RunId.of('run-1')),
    taskId: null,
    teamOfRun: TeamId.of('team_1'),
    trial,
    checkouts,
    workspaceId: WorkspaceId.of('workspace-1'),
    owner: 'acme',
    repository: ' web ',
    base: null,
    diff: DIFF,
    facts,
    request: null,
    now: NOW,
  });

const layer = (
  title: string,
  hunks: string[],
  dependsOn: ProposedLayer['dependsOn'] = [],
): ProposedLayer => ({
  title,
  summary: `${title}, in more words`,
  dependsOn,
  hunks: hunks.map((each) => ({ hunk: HunkId.of(each) })),
  notes: [
    ...new Set(
      hunks.flatMap((each) => DIFF.fileOf(HunkId.of(each))?.path ?? []),
    ),
  ].map((path) => ({ path, note: 'Why it changes' })),
  questions: [],
});

const invitations = (layers: ProposedLayer[]): ProposedCohort => ({
  kind: 'change',
  title: 'Team invitations',
  intent: 'Let admins invite people to a team',
  layers,
});

const LATER = new Date(NOW.getTime() + 60_000);

const problemsOf = (cohorts: DraftedCohort[]): readonly string[] => {
  try {
    generating().propose(cohorts, LATER);
  } catch (error) {
    if (error instanceof InvalidChangeStackError) {
      return error.problems.map((each) => each.message);
    }
    throw error;
  }
  return [];
};

describe('ChangeStack', () => {
  it('is never generated for a run without checkouts, which changes no repository', () => {
    expect(() =>
      generating(
        StackFacts.of({ hunks: [], links: [], imports: [] }),
        false,
        0,
      ),
    ).toThrow(NoStackWithoutCheckoutsError);
  });

  describe('of a trial', () => {
    const kindsOf = (stack: ChangeStack) =>
      stack.pullEvents().map((each) => each.kind);

    it('stays in Spotlight: it says it completed for its trial, and shapes no task’s outcome', () => {
      const stack = generating(
        StackFacts.of({ hunks: [], links: [], imports: [] }),
        true,
      );
      stack.pullEvents();

      const ready = stack.propose(
        [invitations([layer('Everything', ['h1', 'h2', 'h3'])])],
        LATER,
      );

      expect(kindsOf(ready)).toEqual([
        'change-stack.completed',
        'change-stack.trial-settled',
      ]);
    });

    const placed = (incidental: readonly string[] = []) =>
      StackFacts.of({
        hunks: DIFF.hunks.map((each) => ({
          hunk: each.id,
          path: DIFF.fileOf(each.id)?.path ?? '',
          fileClass: incidental.includes(each.id) ? 'lockfile' : 'source',
          incidental: incidental.includes(each.id),
          renamed: false,
          moved: false,
          linkable: false,
          defines: [],
          outside: [],
        })),
        links: [],
        imports: [],
      });

    it('needs no model, and is checked as one layer holding the whole change', () => {
      const stack = generating(placed(['h3']), true);
      stack.pullEvents();

      expect(stack.needsModel).toBe(false);

      const ready = stack.completeWithoutDraft(LATER);

      expect(ready.state).toBe('ready');
      expect(ready.usage.calls).toBe(0);
      expect(
        ready.cohorts.map((cohort) => ({
          kind: cohort.kind,
          hunks: cohort.layers.map((each) =>
            each.hunks.map((entry) => entry.hunk),
          ),
        })),
      ).toEqual([
        { kind: 'change', hunks: [['h1', 'h2']] },
        { kind: 'incidental', hunks: [['h3']] },
      ]);
      expect(ready.checkSteps(ready.entries()).map((step) => step.id)).toEqual([
        WHOLE_STEP,
      ]);
      expect(kindsOf(ready)).toEqual([
        'change-stack.completed',
        'change-stack.trial-settled',
      ]);
    });

    it('leaves no other stack undrafted while it has hunks to place', () => {
      expect(() => generating(placed()).completeWithoutDraft(LATER)).toThrow(
        InvalidChangeStackError,
      );
      expect(
        generating(placed(['h1', 'h2', 'h3'])).completeWithoutDraft(LATER)
          .cohorts,
      ).toHaveLength(1);
    });

    it('says it completed for its trial when it could not be generated', () => {
      const stack = generating(
        StackFacts.of({ hunks: [], links: [], imports: [] }),
        true,
      );
      stack.pullEvents();

      expect(kindsOf(stack.deadLetter(LATER))).toEqual([
        'change-stack.failed',
        'change-stack.trial-settled',
      ]);
    });

    it('belongs to no task', () => {
      expect(() =>
        ChangeStack.startGeneration({
          id: ChangeStackId.of('stack-1'),
          origin: StackOrigin.run(RunId.of('run-1')),
          taskId: TaskId.of('task-1'),
          teamOfRun: TeamId.of('team_1'),
          trial: true,
          checkouts: 1,
          workspaceId: WorkspaceId.of('workspace-1'),
          owner: 'acme',
          repository: 'web',
          base: null,
          diff: DIFF,
          facts: StackFacts.of({ hunks: [], links: [], imports: [] }),
          request: null,
          now: NOW,
        }),
      ).toThrow(InconsistentStateError);
    });

    it('is told apart from a task run’s stack, which posts to GitHub and shapes its task’s outcome', () => {
      const stack = generating();
      stack.pullEvents();

      const ready = stack.propose(
        [invitations([layer('Everything', ['h1', 'h2', 'h3'])])],
        LATER,
      );

      expect(kindsOf(ready)).toEqual([
        'change-stack.completed',
        'change-stack.became-ready',
      ]);
    });
  });

  describe('owner', () => {
    const owned = (taskId: TaskId | null, teamOfRun: TeamId | null) =>
      ChangeStack.startGeneration({
        id: ChangeStackId.of('stack-1'),
        origin: StackOrigin.run(RunId.of('run-1')),
        taskId,
        teamOfRun,
        trial: false,
        checkouts: 1,
        workspaceId: WorkspaceId.of('workspace-1'),
        owner: 'acme',
        repository: 'web',
        base: null,
        diff: DIFF,
        facts: StackFacts.of({ hunks: [], links: [], imports: [] }),
        request: null,
        now: NOW,
      });

    it('belongs to its task, or without a task to the team of its run', () => {
      const ofTask = owned(TaskId.of('task-1'), TeamId.of('team_1'));
      const ofTeam = owned(null, TeamId.of('team_1'));

      expect([ofTask.taskId?.value, ofTask.teamId]).toEqual(['task-1', null]);
      expect([ofTeam.taskId, ofTeam.teamId?.value]).toEqual([null, 'team_1']);
    });

    it('is refused without a task or a team, since nobody could review it', () => {
      expect(() => owned(null, null)).toThrow(NoStackOwnerError);
    });
  });

  describe('from a push to its task’s pull request', () => {
    const HEAD = commitSha('b');

    const pushed = (
      over: {
        taskId?: TaskId | null;
        teamOfRun?: TeamId | null;
        trial?: boolean;
      } = {},
    ) =>
      ChangeStack.startGeneration({
        id: ChangeStackId.of('stack-1'),
        origin: StackOrigin.push(HEAD, Pusher.of(' octocat ')),
        taskId: over.taskId === undefined ? TaskId.of('task-1') : over.taskId,
        teamOfRun: over.teamOfRun ?? null,
        trial: over.trial ?? false,
        checkouts: 1,
        workspaceId: WorkspaceId.of('workspace-1'),
        owner: 'acme',
        repository: 'web',
        base: null,
        diff: DIFF,
        facts: StackFacts.of({ hunks: [], links: [], imports: [] }),
        request: null,
        now: NOW,
      });

    it('belongs to its task, comes from no run, and keeps who pushed which commit', () => {
      const stack = pushed();

      expect(stack.taskId?.value).toBe('task-1');
      expect(stack.runId).toBeNull();
      expect(stack.origin).toEqual({
        kind: 'push',
        head: HEAD,
        pushedBy: Pusher.of('octocat'),
      });
    });

    it('is refused as invalid without a task, or for a trial', () => {
      expect(() =>
        pushed({ taskId: null, teamOfRun: TeamId.of('team_1') }),
      ).toThrow(InvalidChangeStackError);
      expect(() =>
        pushed({ taskId: null, teamOfRun: TeamId.of('team_1') }),
      ).toThrow('comes from a push');
      expect(() =>
        pushed({ taskId: null, teamOfRun: TeamId.of('team_1'), trial: true }),
      ).toThrow('comes from a push');
    });

    it('says it completed for its task, and neither became ready for a run nor settled a trial', () => {
      const stack = pushed();
      stack.pullEvents();

      const events = stack
        .propose(
          [invitations([layer('Everything', ['h1', 'h2', 'h3'])])],
          LATER,
        )
        .pullEvents();

      expect(events.map((each) => each.kind)).toEqual([
        'change-stack.completed',
      ]);
      expect(events[0]).toMatchObject({
        runId: null,
        taskId: TaskId.of('task-1'),
        trial: false,
      });
    });

    it('says only that it failed when it could not be generated', () => {
      const stack = pushed();
      stack.pullEvents();

      expect(
        stack
          .deadLetter(LATER)
          .pullEvents()
          .map((each) => each.kind),
      ).toEqual(['change-stack.failed']);
    });

    it('is told apart from a run’s stack, which says which run and task it completed for', () => {
      const stack = ChangeStack.startGeneration({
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
        diff: DIFF,
        facts: StackFacts.of({ hunks: [], links: [], imports: [] }),
        request: null,
        now: NOW,
      });

      const [completed] = stack
        .propose(
          [invitations([layer('Everything', ['h1', 'h2', 'h3'])])],
          LATER,
        )
        .pullEvents();

      expect(completed).toMatchObject({
        kind: 'change-stack.completed',
        runId: RunId.of('run-1'),
        taskId: TaskId.of('task-1'),
      });
    });
  });

  it('starts generating, with nothing completed', () => {
    const stack = generating();

    expect(stack.state).toBe('generating');
    expect(stack.pullEvents()).toEqual([]);
    expect(stack.repository?.value).toBe('web');
    expect(stack.cohorts).toEqual([]);
    expect(stack.completedAt).toBeNull();
  });

  it('becomes ready with a stack that assigns every hunk once, in order', () => {
    const ready = generating().propose(
      [
        invitations([
          layer('Data model', ['h1']),
          layer('API', ['h2'], [{ layer: 1, because: ['invitation'] }]),
          layer('UI', ['h3'], [{ layer: 2, because: [' createInvitation '] }]),
        ]),
      ],
      LATER,
    );

    expect(ready.state).toBe('ready');
    expect(ready.completedAt).toEqual(LATER);
    expect(ready.cohorts[0]?.id).toBe('c1');
    expect(ready.cohorts[0]?.layers.map((each) => each.id)).toEqual([
      'c1.l1',
      'c1.l2',
      'c1.l3',
    ]);
    expect(ready.cohorts[0]?.layers[2]?.dependsOn).toEqual([
      { layer: 'c1.l2', because: ['createInvitation'] },
    ]);
  });

  it('rejects a stack that leaves a hunk out or assigns one twice', () => {
    expect(
      problemsOf([
        invitations([layer('Data model', ['h1', 'h1']), layer('API', ['h2'])]),
      ]),
    ).toEqual(['assigns h1 2 times', 'leaves h3 out']);
  });

  it('rejects a change the diff does not contain', () => {
    expect(
      problemsOf([
        invitations([layer('Everything', ['h1', 'h2', 'h3', 'h9'])]),
      ]),
    ).toEqual(['cohort 1, layer 1 names h9, which is not in the diff']);
  });

  it('rejects a layer that depends on itself or on a later layer', () => {
    expect(
      problemsOf([
        invitations([
          layer('Data model', ['h1'], [{ layer: 2, because: ['api'] }]),
          layer('API', ['h2', 'h3'], [{ layer: 2, because: ['api'] }]),
        ]),
      ]),
    ).toEqual([
      'cohort 1, layer 1 depends on layer 2, but a layer only depends on an earlier layer of its own cohort',
      'cohort 1, layer 2 depends on layer 2, but a layer only depends on an earlier layer of its own cohort',
    ]);
  });

  it('rejects a dependency that does not say what it uses', () => {
    expect(
      problemsOf([
        invitations([
          layer('Data model', ['h1']),
          layer('Rest', ['h2', 'h3'], [{ layer: 1, because: [' '] }]),
        ]),
      ]),
    ).toEqual([
      'cohort 1, layer 2 depends on layer 1 without naming what it uses from it',
    ]);
  });

  it('rejects a stack that places a hunk the diff does not have, so the model can mend it', () => {
    expect(
      problemsOf([
        {
          ...invitations([layer('Everything', ['h1', 'h2', 'h3'])]),
          layers: [
            {
              ...layer('Everything', ['h1', 'h2', 'h3']),
              hunks: [{ hunk: 'h1' }, { hunk: 'h2' }, { hunk: 'hx' }],
            },
          ],
        },
      ]),
    ).toEqual(['cohort 1, layer 1 names hx, which is not in the diff']);
  });

  it('rejects a stack with an empty cohort or no cohorts at all', () => {
    expect(problemsOf([])).toContain('has no cohorts');
    expect(problemsOf([invitations([])])).toContain('cohort 1 has no layers');
  });

  it('fails with why it stopped, as a code', () => {
    const failed = generating().stopForBrokenRules(LATER);

    expect(failed.state).toBe('failed');
    expect(failed.failure).toBe('broke-rules');
    expect(failed.pullEvents().map((each) => each.kind)).toEqual([
      'change-stack.failed',
    ]);
  });

  it('completes only once', () => {
    const failed = generating().deadLetter(LATER);

    expect(() =>
      failed.propose(
        [invitations([layer('Everything', ['h1', 'h2', 'h3'])])],
        LATER,
      ),
    ).toThrow(InvalidChangeStackError);
  });

  it('renews the lease of a worker still generating it, without counting another attempt', () => {
    const renewed = generating().leaseJob(NOW).renewJobLease(LATER);

    expect(renewed.job.attempts).toBe(1);
    expect(renewed.job.isDue(new Date(NOW.getTime() + JOB_LEASE_MS + 1))).toBe(
      false,
    );
    expect(
      renewed.job.isDue(new Date(LATER.getTime() + JOB_LEASE_MS + 1)),
    ).toBe(true);
  });

  it('waits for its drafting session without spending an attempt', () => {
    const at = new Date(LATER.getTime() + 15_000);
    const waiting = generating().leaseJob(NOW).waitJob(at);

    expect(waiting.state).toBe('generating');
    expect(waiting.job.attempts).toBe(0);
    expect(waiting.job.isDue(LATER)).toBe(false);
    expect(waiting.job.isDue(new Date(at.getTime() + WAIT_MS))).toBe(true);
    expect(waiting.job.waitingSince).toEqual(at);
  });

  it('drafts in the round of its job: a wait keeps the round, a retry starts a new one', () => {
    const leased = generating().leaseJob(NOW);
    const waited = leased
      .waitJob(LATER)
      .leaseJob(new Date(LATER.getTime() + WAIT_MS));
    const retried = leased
      .scheduleRetry(LATER)
      .leaseJob(new Date(LATER.getTime() + 3_600_000));

    expect(
      leased
        .draftingRound()
        .equals(DraftingRound.draft(ChangeStackId.of('stack-1'), 1)),
    ).toBe(true);
    expect(waited.draftingRound().equals(leased.draftingRound())).toBe(true);
    expect(retried.draftingRound().equals(leased.draftingRound())).toBe(false);
  });

  it('keeps the session of a server that was cut off, and numbers the next one after its answer was used', () => {
    const first = generating().leaseJob(NOW);
    const takenOver = first.leaseJob(new Date(NOW.getTime() + JOB_LEASE_MS));
    const next = takenOver
      .scheduleRetry(LATER)
      .leaseJob(new Date(LATER.getTime() + 3_600_000));

    // An error says nothing of the session, so it costs the try, as ever.
    expect([first.session, takenOver.session, next.session]).toEqual([1, 1, 3]);
    expect(takenOver.draftingRound().attempt).toBe(1);
    expect(takenOver.scheduleRetry(LATER).session).toBeNull();
  });

  describe('that takes over from a server that was lost', () => {
    const DAY = 24 * 60 * 60 * 1000;
    const leasedAt = (...times: readonly number[]) =>
      times.reduce(
        (stack, after) => stack.leaseJob(new Date(NOW.getTime() + after)),
        generating(),
      );
    const nextSession = (stack: ChangeStack, after: number) => {
      const at = new Date(NOW.getTime() + after);

      expect(stack.job.isDue(at)).toBe(true);
      return stack.leaseJob(at).session;
    };

    it('asks for another session in the same try when the one it found gave nothing, however late the first wait is', () => {
      const failure = SessionFailure.of('run-failed');
      const problems = [StackProblem.shape('leaves h2 out')];

      for (const after of [JOB_LEASE_MS, 3 * DAY]) {
        const at = new Date(NOW.getTime() + after);
        const over = leasedAt(0, after);

        expect(nextSession(over.settleUndrafted(failure, at), after)).toBe(2);
        expect(
          nextSession(
            over.settleUndrafted(SessionFailure.of('no-harness'), at),
            after,
          ),
        ).toBe(MAX_JOB_ATTEMPTS);

        const broken = over.retryForBrokenRules(problems, at);
        expect(broken.problems).toEqual(problems);
        expect(nextSession(broken, after)).toBe(2);
      }
    });

    it('reads the session a last time once the day to wait is over, and is given up when that gives nothing', () => {
      const at = new Date(NOW.getTime() + 2 * DAY);
      const over = generating()
        .leaseJob(NOW)
        .waitJob(NOW)
        .leaseJob(LATER)
        .leaseJob(at);

      expect(over.session).toBe(1);
      const ends = [
        over.settleUndrafted(SessionFailure.of('run-failed'), at),
        over.retryForBrokenRules([StackProblem.shape('leaves h2 out')], at),
        over.waitJob(at).deadLetter(at),
      ];
      expect(over.waitJob(at).jobExhausted).toBe(true);
      expect(ends.map((each) => each.failure)).toEqual([
        'no-draft-in-time',
        'no-draft-in-time',
        'no-draft-in-time',
      ]);
      expect(
        over.settleUndrafted(SessionFailure.of('no-harness'), at).failure,
      ).toBe('not-generated');
    });

    it('has its last try for a session of its own, and is given up after that', () => {
      const failure = SessionFailure.of('run-failed');
      const last = [1, 2, 3].map((times) => times * JOB_LEASE_MS);
      const at = new Date(NOW.getTime() + 3 * JOB_LEASE_MS);
      const asked = leasedAt(0, ...last)
        .settleUndrafted(failure, at)
        .leaseJob(at);

      expect(asked.session).toBe(MAX_JOB_ATTEMPTS);
      expect(asked.settleUndrafted(failure, at).state).toBe('failed');
      expect(leasedAt(0, ...last).jobExhausted).toBe(true);
    });
  });

  it('wakes the job that waits for the session of its round, and nothing else', () => {
    const waiting = generating().leaseJob(NOW).waitJob(NOW);
    const round = DraftingRound.draft(ChangeStackId.of('stack-1'), 1);

    expect(waiting.wake(round, LATER).job.isDue(LATER)).toBe(true);
    expect(
      waiting.wake(DraftingRound.draft(ChangeStackId.of('stack-2'), 1), LATER),
    ).toBe(waiting);
    expect(
      waiting.wake(
        DraftingRound.redraft(
          StackCheckId.first(ChangeStackId.of('stack-1')),
          1,
        ),
        LATER,
      ),
    ).toBe(waiting);

    const leased = generating().leaseJob(NOW);
    expect(leased.wake(round, LATER)).toBe(leased);
  });

  it('stops undrafted where its session cannot run, and drafts again after any other failure', () => {
    for (const reason of ['no-harness', 'base-run-elsewhere'] as const) {
      const stopped = generating()
        .leaseJob(NOW)
        .settleUndrafted(SessionFailure.of(reason), LATER);

      expect(stopped.state).toBe('failed');
      expect(stopped.failure).toBe('not-generated');
    }

    for (const reason of ['run-failed', 'no-result'] as const) {
      const retried = generating()
        .leaseJob(NOW)
        .settleUndrafted(SessionFailure.of(reason), LATER);

      expect(retried.state).toBe('generating');
      expect(retried.job.isDue(LATER)).toBe(false);
    }
  });

  it('is redrafted only in a round of its own check', () => {
    const ready = generating().propose(
      [invitations([layer('Everything', ['h1', 'h2', 'h3'])])],
      LATER,
    );
    const check = StackCheckId.first(ready.id);

    expect(() => ready.redraftingRound(check)).toThrow(InvalidChangeStackError);
    expect(() => ready.draftingRound()).toThrow(InvalidChangeStackError);

    const round = ready.requestRedraft().leaseJob(LATER).redraftingRound(check);

    expect(round.equals(DraftingRound.redraft(check, 1))).toBe(true);
    expect(
      ready
        .requestRedraft()
        .leaseJob(LATER)
        .leaseJob(new Date(LATER.getTime() + JOB_LEASE_MS))
        .redraftingRound(check)
        .equals(round),
    ).toBe(true);
    expect(() =>
      ready
        .requestRedraft()
        .redraftingRound(StackCheckId.first(ChangeStackId.of('stack-2'))),
    ).toThrow(InvalidChangeStackError);
  });

  it('leaves the stack to the server that has it once its lease is over, or on the last attempt', () => {
    const round = DraftingRound.draft(ChangeStackId.of('stack-1'), 1);
    const over = new Date(NOW.getTime() + JOB_LEASE_MS + 1);
    const nearlyOver = (lease: Date) =>
      new Date(lease.getTime() + JOB_LEASE_MS - 1_000);
    const before = new Date(NOW.getTime() - WAIT_MS);
    const late = generating().leaseJob(before).waitJob(before).leaseJob(NOW);
    const lastLease = new Date(NOW.getTime() + 3 * JOB_LEASE_MS);
    const last = [1, 2, 3].reduce(
      (stack, times) =>
        stack.leaseJob(new Date(NOW.getTime() + times * JOB_LEASE_MS)),
      late,
    );

    expect(late.wake(round, over)).toBe(late);
    expect(late.wake(round, nearlyOver(NOW)).job.isDue(nearlyOver(NOW))).toBe(
      true,
    );
    expect(last.wake(round, nearlyOver(lastLease))).toBe(last);
  });

  it('drafts again with the problems of a draft that broke its rules, and stops once its attempts run out', () => {
    const problems = [StackProblem.shape('leaves h2 out')];
    const retried = generating()
      .leaseJob(NOW)
      .retryForBrokenRules(problems, LATER);

    expect(retried.state).toBe('generating');
    expect(retried.problems).toEqual(problems);
    expect(retried.job.isDue(LATER)).toBe(false);

    let exhausted = generating();
    for (let at = 0; at < MAX_JOB_ATTEMPTS; at += 1) {
      exhausted = exhausted
        .scheduleRetry(new Date(NOW.getTime() + at * 3_600_000))
        .leaseJob(new Date(NOW.getTime() + (at + 1) * 3_600_000));
    }
    const stopped = exhausted.retryForBrokenRules(problems, LATER);

    expect(stopped.state).toBe('failed');
    expect(stopped.failure).toBe('broke-rules');
    expect(stopped.problems).toEqual([]);
  });

  it('forgets the problems of earlier drafts once a draft is accepted', () => {
    const ready = generating()
      .leaseJob(NOW)
      .retryForBrokenRules([StackProblem.shape('leaves h2 out')], LATER)
      .propose([invitations([layer('Everything', ['h1', 'h2', 'h3'])])], LATER);

    expect(ready.problems).toEqual([]);
  });

  it('is not generated when no session can draft it', () => {
    const stopped = generating().leaseJob(NOW).stopUndrafted(LATER);

    expect(stopped.state).toBe('failed');
    expect(stopped.failure).toBe('not-generated');
  });

  it('is leased to one worker at a time while it is generated', () => {
    const leased = generating().leaseJob(NOW);

    expect(leased.hasPendingJob).toBe(true);
    expect(leased.job.attempts).toBe(1);
    expect(leased.job.isDue(LATER)).toBe(false);
    expect(() => leased.leaseJob(LATER)).toThrow(InvalidChangeStackError);
    expect(leased.job.isDue(new Date(NOW.getTime() + JOB_LEASE_MS + 1))).toBe(
      true,
    );
  });

  it('is retried later, waiting longer each time, then dead-lettered', () => {
    const DAY = 24 * 60 * 60 * 1000;
    const at = (day: number) => new Date(NOW.getTime() + day * DAY);

    const once = generating().leaseJob(at(0)).scheduleRetry(at(0));
    const twice = once.leaseJob(at(1)).scheduleRetry(at(1));

    expect(once.state).toBe('generating');
    expect(once.job.nextAttemptAt).toEqual(
      new Date(at(0).getTime() + JOB_BACKOFF_MS),
    );
    expect(twice.job.nextAttemptAt).toEqual(
      new Date(at(1).getTime() + JOB_BACKOFF_MS * 2),
    );

    let exhausted = generating();
    for (let day = 0; day < MAX_JOB_ATTEMPTS; day += 1) {
      exhausted = exhausted.leaseJob(at(day)).scheduleRetry(at(day));
    }

    expect(exhausted.state).toBe('failed');
    expect(exhausted.failure).toBe('not-generated');
    expect(exhausted.hasPendingJob).toBe(false);
  });

  it('needs a model only for hunks it does not set aside as incidental', () => {
    const facts = (incidental: boolean) =>
      StackFacts.of({
        hunks: DIFF.hunks.map((each) => ({
          hunk: each.id,
          path: DIFF.fileOf(each.id)?.path ?? '',
          fileClass: incidental ? 'lockfile' : 'source',
          incidental,
          renamed: false,
          moved: false,
          linkable: !incidental,
          defines: [],
          outside: [],
        })),
        links: [],
        imports: [],
      });

    expect(generating(facts(true)).needsModel).toBe(false);
    expect(generating(facts(false)).needsModel).toBe(true);
  });

  it('asks for no redraft without a check', () => {
    const ready = generating().propose(
      [invitations([layer('Everything', ['h1', 'h2', 'h3'])])],
      LATER,
    );

    expect(ready.requestRedraft().redraftFor(null)).toBeNull();
  });

  it('has no pending job once it completes', () => {
    const ready = generating()
      .leaseJob(NOW)
      .propose([invitations([layer('Everything', ['h1', 'h2', 'h3'])])], LATER);

    expect(ready.hasPendingJob).toBe(false);
    expect(ready.job.attempts).toBe(0);
    expect(ready.scheduleRetry(LATER)).toBe(ready);
    expect(() => ready.leaseJob(LATER)).toThrow(InvalidChangeStackError);
  });
});

describe('ChangeStack with facts from the code', () => {
  const USES = [
    {
      kind: 'uses' as const,
      from: HunkId.of('h2'),
      to: HunkId.of('h1'),
      because: ['Invitation'],
    },
  ];
  const factsWith = (links: HunkLink[]) =>
    StackFacts.of({ hunks: [], links, imports: [] });

  it('rejects a stack that separates a hunk from what it uses', () => {
    const apart = (): string[] => {
      try {
        generating(factsWith(USES)).propose(
          [
            invitations([layer('API', ['h2', 'h3'])]),
            invitations([layer('Model', ['h1'])]),
          ],
          LATER,
        );
      } catch (error) {
        if (!(error instanceof InvalidChangeStackError)) {
          throw error;
        }
        return error.problems.map((each) => each.message);
      }
      return [];
    };

    expect(apart()).toEqual([
      'h2 uses Invitation from h1, so they belong in the same cohort',
    ]);
  });

  it('puts a layer that comes before what it uses after it', () => {
    const ready = generating(factsWith(USES)).propose(
      [invitations([layer('API', ['h2', 'h3']), layer('Model', ['h1'])])],
      LATER,
    );

    expect(
      ready.cohorts[0]?.layers.map((each) =>
        each.hunks.map((entry) => entry.hunk),
      ),
    ).toEqual([['h1'], ['h2', 'h3']]);
  });

  it('works out what a layer depends on from the facts, alongside what was proposed', () => {
    const ready = generating(
      factsWith([
        ...USES,
        {
          kind: 'uses',
          from: HunkId.of('h3'),
          to: HunkId.of('h2'),
          because: ['POST /invitations'],
        },
        {
          kind: 'uses',
          from: HunkId.of('h3'),
          to: HunkId.of('h1'),
          because: ['Invitation'],
        },
      ]),
    ).propose(
      [
        invitations([
          layer('Model', ['h1']),
          layer('API', ['h2'], [{ layer: 1, because: ['createInvitation'] }]),
          layer('UI', ['h3']),
        ]),
      ],
      LATER,
    );

    const [, api, ui] = optionalItems(ready.cohorts[0]?.layers ?? []);

    expect(api?.dependsOn).toEqual([
      { layer: 'c1.l1', because: ['createInvitation', 'Invitation'] },
    ]);
    expect(ui?.dependsOn).toEqual([
      { layer: 'c1.l1', because: ['Invitation'] },
      { layer: 'c1.l2', because: ['POST /invitations'] },
    ]);
  });

  describe('moved code', () => {
    const MOVES: HunkLink[] = [
      {
        kind: 'moves',
        from: HunkId.of('h3'),
        to: HunkId.of('h1'),
        because: ['schema.ts → Invite.tsx'],
      },
    ];

    it('puts moved code that a stack parts in one layer', () => {
      const ready = generating(factsWith(MOVES)).propose(
        [
          invitations([
            layer('Model', ['h1']),
            layer('API', ['h2']),
            layer('UI', ['h3']),
          ]),
        ],
        LATER,
      );

      expect(
        ready.cohorts[0]?.layers.map((each) =>
          each.hunks.map((entry) => entry.hunk),
        ),
      ).toEqual([['h2'], ['h3', 'h1']]);
    });

    it('names the problems of the proposal when the stack fails after putting moved code together', () => {
      const facts = factsWith([
        ...MOVES,
        {
          kind: 'uses',
          from: HunkId.of('h2'),
          to: HunkId.of('h1'),
          because: ['Invitation'],
        },
      ]);

      expect(() =>
        generating(facts).propose(
          [
            invitations([layer('Model', ['h1']), layer('UI', ['h3'])]),
            invitations([layer('API', ['h2'])]),
          ],
          LATER,
        ),
      ).toThrow(
        expect.objectContaining({
          problems: [
            expect.objectContaining({
              message:
                'h2 uses Invitation from h1, so they belong in the same cohort',
            }),
            expect.objectContaining({
              message:
                'h3 moves code from h1, so they belong in the same layer',
            }),
          ],
        }),
      );
    });

    it('names the problems of the proposal when putting moved code together does not help', () => {
      const proposed = [
        invitations([
          layer('Model', ['h1']),
          { ...layer('API', ['h2']), title: '' },
          layer('UI', ['h3']),
        ]),
      ];

      expect(() =>
        generating(factsWith(MOVES)).propose(proposed, LATER),
      ).toThrow(
        expect.objectContaining({
          problems: [
            expect.objectContaining({
              message:
                'cohort 1, layer 2 needs a title of at most 120 characters',
            }),
            expect.objectContaining({
              message:
                'h3 moves code from h1, so they belong in the same layer',
            }),
          ],
        }),
      );
    });
  });
});

describe('ChangeStack read back from what was stored', () => {
  const ready = () =>
    generating().propose(
      [
        invitations([
          layer('Model', ['h1']),
          layer('API', ['h2']),
          layer('UI', ['h3']),
        ]),
      ],
      LATER,
    );

  const readyStage = () => {
    const { stage } = ready();
    if (stage.kind !== 'ready') {
      throw new Error('expected a ready stack');
    }
    return stage;
  };

  const stored = (over: Partial<Parameters<typeof ChangeStack.rehydrate>[0]>) =>
    ChangeStack.rehydrate({
      id: ChangeStackId.of('stack-1'),
      origin: StackOrigin.run(RunId.of('run-1')),
      taskId: null,
      teamId: TeamId.of('team_1'),
      trial: false,
      workspaceId: WorkspaceId.of('workspace-1'),
      owner: 'acme',
      repository: RepositoryName.of('web'),
      base: null,
      diff: DIFF,
      facts: StackFacts.of({ hunks: [], links: [], imports: [] }),
      stage: readyStage(),
      startedAt: ready().startedAt,
      job: ready().job,
      session: ready().session,
      usage: ModelUsage.none(),
      request: ready().request,
      previous: null,
      problems: [],
      version: 1,
      ...over,
    });

  it('takes a stack back as it was left', () => {
    expect(stored({}).state).toBe('ready');
  });

  it('goes on from what a server left that knows no session numbers', () => {
    const left = (
      session: number | null,
      attempts: number,
      waitingSince: Date | null,
    ) =>
      stored({
        stage: { kind: 'generating', held: false },
        job: PendingJob.rehydrate({
          attempts,
          nextAttemptAt: NOW,
          waitingSince,
        }),
        session,
      }).leaseJob(NOW).session;

    // It used the answer of session 1, which was no good, and retries: nothing says so, and it is read again.
    expect(left(1, 1, null)).toBe(1);
    // It mended nothing yet, and left the number of the draft.
    expect(left(2, 0, null)).toBe(1);
    // It waits for the session of its first attempt.
    expect(left(null, 0, NOW)).toBe(1);
    // It took over from a server that had asked for session 1, and was cut off itself.
    expect(left(1, 2, NOW)).toBe(1);
    // It was cut off, and nothing says which session it asked for.
    expect(left(null, 1, NOW)).toBe(2);
  });

  it('is refused when stored with a session that has no number', () => {
    for (const session of [0, 1.5]) {
      expect(() => stored({ session })).toThrow(InconsistentStateError);
    }
  });

  it('is refused when stored revised against no previous stack', () => {
    expect(() =>
      stored({
        stage: {
          ...readyStage(),
          removed: [
            { previous: LayerId.of('c1.l1'), cohort: 'Old', title: 'Gone' },
          ],
        },
      }),
    ).toThrow(InconsistentStateError);
  });

  it('takes back a stack from a push of its task, and refuses one with no task', () => {
    const origin = StackOrigin.push(commitSha('c'), null);

    expect(
      stored({ origin, taskId: TaskId.of('task-1'), teamId: null }).runId,
    ).toBeNull();
    expect(() => stored({ origin })).toThrow(InconsistentStateError);
  });

  it('is refused when stored with both a task and a team', () => {
    expect(() =>
      stored({ taskId: TaskId.of('task-1'), teamId: TeamId.of('team_1') }),
    ).toThrow(InconsistentStateError);
  });

  it('rejects a ready stack that leaves a hunk out, or assigns one twice', () => {
    const [cohort] = optionalItems(ready().cohorts);
    if (cohort === undefined) {
      throw new Error('expected a ready cohort');
    }
    const withoutUI = [{ ...cohort, layers: cohort.layers.slice(0, 2) }];

    expect(() =>
      stored({ stage: { ...readyStage(), cohorts: withoutUI } }),
    ).toThrow(InconsistentStateError);
    expect(() =>
      stored({ stage: { ...readyStage(), cohorts: withoutUI } }),
    ).toThrow('leaves h3 out');

    const twice = [
      {
        ...cohort,
        layers: [...cohort.layers, cohort.layers[0]],
      },
    ];

    expect(() =>
      stored({ stage: { ...readyStage(), cohorts: twice } }),
    ).toThrow('assigns h1 2 times');
  });

  it('rejects a stack that is ready with nothing assigned', () => {
    expect(() => stored({ stage: { ...readyStage(), cohorts: [] } })).toThrow(
      'is ready, yet assigns nothing',
    );
  });

  describe('questions', () => {
    const asking = () =>
      generating().propose(
        [
          invitations([
            layer('Add the table', ['h1']),
            {
              ...layer('Add the API and the form', ['h2', 'h3']),
              questions: [
                {
                  question: 'What does the form send when the table is full?',
                  answer: 'Nothing; the API refuses it first.',
                  hunks: [HunkId.of('h1'), HunkId.of('h2')],
                },
              ],
            },
          ]),
        ],
        LATER,
      );

    it('finds a question it asks, with the hunks that show its answer', () => {
      const stack = asking();
      const question = stack.question(QuestionId.of('c1.l2.q1'));

      expect(question.answer).toBe('Nothing; the API refuses it first.');
      expect(stack.citedBy(question)).toEqual([
        { path: 'schema.ts', patch: '@@ -1 +1 @@\n-before\n+invitation table' },
        {
          path: 'invite.api.ts',
          patch: '@@ -1 +1 @@\n-before\n+POST /invitations',
        },
      ]);
    });

    it('finds the question only as the person read it', () => {
      const id = QuestionId.of('c1.l2.q1');
      const { question } = asking().question(id);

      expect(asking().question(id, question).question).toBe(question);
      expect(() => asking().question(id, 'What was asked before?')).toThrow(
        QuestionChangedError,
      );
    });

    it('asks nothing it did not generate, and nothing before it is ready', () => {
      expect(() => asking().question(QuestionId.of('c1.l1.q1'))).toThrow(
        UnknownQuestionError,
      );
      expect(() => generating().question(QuestionId.of('c1.l2.q1'))).toThrow(
        UnknownQuestionError,
      );
    });
  });
});
