import { ChangeStack } from '@change-review/domain/aggregates/change-stack.aggregate';
import { StackCheck } from '@change-review/domain/aggregates/stack-check.aggregate';
import { LeasedStackCheckDeleted } from '@change-review/domain/events/leased-stack-check-deleted.event';
import { StackCheckLeaseReleased } from '@change-review/domain/events/stack-check-lease-released.event';
import { StackCheckQueued } from '@change-review/domain/events/stack-check-queued.event';
import { StackCheckReservationDropped } from '@change-review/domain/events/stack-check-reservation-dropped.event';
import { StackChecked } from '@change-review/domain/events/stack-checked.event';
import { InvalidChangeStackError } from '@change-review/domain/exceptions/invalid-change-stack.error';
import { InvalidStackCheckError } from '@change-review/domain/exceptions/invalid-stack-check.error';
import { StackCheckNotLeasedError } from '@change-review/domain/exceptions/stack-check-not-leased.error';
import { ChangeStackId } from '@change-review/domain/value-objects/change-stack-id.vo';
import { CheckRequest } from '@change-review/domain/value-objects/check-request.vo';
import {
  Diff,
  type DiffFile,
} from '@change-review/domain/value-objects/diff.vo';
import { RepositoryStack } from '@change-review/domain/value-objects/repository-stack.vo';
import {
  RunnerAssignment,
  WAITING_LIMIT_MS,
} from '@change-review/domain/value-objects/runner-assignment.vo';
import {
  RunnerClaim,
  MAX_ATTEMPTS,
  MAX_LEASE_MS,
} from '@change-review/domain/value-objects/runner-claim.vo';
import { StackCheckId } from '@change-review/domain/value-objects/stack-check-id.vo';
import type {
  CheckedStep,
  StepId,
} from '@change-review/domain/value-objects/stack-check.vo';
import {
  parseStoredSkip,
  provisionFailed,
  skipOf,
  WHOLE_STEP,
} from '@change-review/domain/value-objects/stack-check.vo';
import type { ProposedCohort } from '@change-review/domain/value-objects/stack-cohort.vo';
import { StackFacts } from '@change-review/domain/value-objects/stack-facts.vo';
import { HunkId, LayerId } from '@change-review/domain/value-objects/stack-ids';
import { StackOrigin } from '@change-review/domain/value-objects/stack-origin.vo';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { PoolId } from '@shared-kernel/domain/value-objects/pool-id.vo';
import { ProvisionFailure } from '@shared-kernel/domain/value-objects/provision-failure.vo';
import { Provisioning } from '@shared-kernel/domain/value-objects/provisioning.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import { RunnerOffer } from '@shared-kernel/domain/value-objects/runner-offer.vo';
import { RunnerPlacement } from '@shared-kernel/domain/value-objects/runner-placement.vo';
import { RunnerReservation } from '@shared-kernel/domain/value-objects/runner-reservation.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const stepOf = (raw: string): StepId =>
  raw === WHOLE_STEP ? WHOLE_STEP : LayerId.of(raw);

const changed = (path: string, at: number): DiffFile => ({
  path,
  previousPath: null,
  status: 'modified',
  binary: false,
  hunks: [
    {
      id: HunkId.at(at + 1),
      oldStart: 1,
      oldLines: 1,
      newStart: 1,
      newLines: 1,
      patch: '@@ -1 +1 @@\n-before\n+after',
    },
  ],
});

const DIFF = Diff.of(
  ['schema.ts', 'api.ts', 'form.tsx', 'package-lock.json', 'docs.md'].map(
    changed,
  ),
);

const NOW = new Date('2026-09-16T10:00:00Z');

const LATER = new Date(NOW.getTime() + 60_000);

const RUNNER = RunnerId.of('runner_1');

const OTHER = RunnerId.of('runner_2');

const ANY = RunnerOffer.none();

const RESERVED_UNTIL = new Date(LATER.getTime() + 5 * 60_000);

const HTTP_ERROR = ProvisionFailure.of('http-error', 'answered 503');

const WAIT_EXPIRED = new Date(LATER.getTime() + WAITING_LIMIT_MS + 1);

const cohort = (
  title: string,
  layers: string[][],
  kind: ProposedCohort['kind'] = 'change',
): ProposedCohort => ({
  kind,
  title,
  intent: title,
  layers: layers.map((hunks, at) => ({
    title: `${title} ${at + 1}`,
    summary: `${title} ${at + 1}`,
    dependsOn: [],
    hunks: hunks.map((hunk) => ({ hunk: HunkId.of(hunk) })),
    notes: hunks.map((hunk) => ({
      path: DIFF.fileOf(HunkId.of(hunk))?.path ?? hunk,
      note: 'Why it changes',
    })),
    questions: [],
  })),
});

const stack = (diff = DIFF) =>
  ChangeStack.startGeneration({
    id: ChangeStackId.of('stack-1'),
    origin: StackOrigin.run(RunId.of('run-1')),
    taskId: null,
    teamOfRun: TeamId.of('team_1'),
    trial: false,
    checkouts: 1,
    workspaceId: WorkspaceId.of('workspace-1'),
    owner: 'acme',
    repository: null,
    base: null,
    diff,
    facts: StackFacts.of({ hunks: [], links: [], imports: [] }),
    request: CheckRequest.of('npx tsc --noEmit', null),
    now: NOW,
  }).propose(
    [
      cohort('Invitations', [['h1'], ['h2', 'h3']]),
      cohort('Docs', [['h5']]),
      cohort('Lockfile', [['h4']], 'incidental'),
    ],
    LATER,
  );

const waiting = () => {
  const ready = stack();
  const check = StackCheck.begin({
    stackId: ready.id,
    runId: ready.runId,
    taskId: null,
    teamId: TeamId.of('team_1'),
    trial: false,
    workspaceId: ready.workspaceId,
    request: CheckRequest.of('npx tsc --noEmit', null),
    stack: RepositoryStack.of(ready),
    entries: ready.entries(),
    now: LATER,
  });

  check.pullEvents();
  return check;
};

const checking = () => {
  const check = waiting().claimedFor(RUNNER, ANY, LATER);

  check.pullEvents();
  return check;
};

const planned = () => {
  const ready = stack();
  return {
    steps: ready.checkSteps(ready.entries()),
    layers: ready.layers(),
    leftOut: [],
  };
};

const step = (id: string, passes: boolean, output = ''): CheckedStep => ({
  step: stepOf(id),
  passed: passes,
  output,
  durationMs: 1200,
});

const kinds = (check: StackCheck) =>
  check.pullEvents().map((event) => event.kind);

const rehydrated = ({
  recheck = false,
  ...over
}: Partial<Parameters<typeof StackCheck.rehydrate>[0]> & {
  recheck?: boolean;
}) =>
  StackCheck.rehydrate({
    id: StackCheckId.of(ChangeStackId.of('stack-1'), recheck),
    runId: RunId.of('run-1'),
    taskId: null,
    teamId: TeamId.of('team_1'),
    trial: false,
    workspaceId: WorkspaceId.of('workspace-1'),
    request: CheckRequest.of('npx tsc --noEmit', null),
    stack: RepositoryStack.of({ repository: null, startedAt: LATER }),
    stage: { kind: 'waiting', assignment: RunnerAssignment.none() },
    entries: [],
    redraftCount: 0,
    waitingSince: LATER,
    version: 0,
    ...over,
  });

const failedAgain = (check: StackCheck, failure = HTTP_ERROR) => {
  const due = check.provisioning.nextAttemptAt ?? LATER;

  return check
    .reservedFor(RUNNER, PoolId.of('pool_burst'), due)
    .provisionFailed(RUNNER, failure, due);
};

describe('StackCheck', () => {
  it('records that it waits for a runner once it begins, so a waiting claim tries again', () => {
    const ready = stack();
    const begun = StackCheck.beginFor(ready, LATER);

    expect(begun?.pullEvents()).toEqual([
      new StackCheckQueued(StackCheckId.first(ready.id), ready.workspaceId),
    ]);
  });

  it('begins for a stack once it is ready with a check to run, and for no other', () => {
    const ready = stack();
    const begun = StackCheck.beginFor(ready, LATER);

    expect(begun?.id).toEqual(StackCheckId.first(ready.id));
    expect(begun?.entries).toEqual(ready.entries());
    expect(begun?.request).toEqual(ready.request);
    expect(
      StackCheck.beginFor(
        ChangeStack.startGeneration({
          id: ChangeStackId.of('stack-2'),
          origin: StackOrigin.run(RunId.of('run-1')),
          taskId: null,
          teamOfRun: TeamId.of('team_1'),
          trial: false,
          checkouts: 1,
          workspaceId: WorkspaceId.of('workspace-1'),
          owner: 'acme',
          repository: null,
          base: null,
          diff: DIFF,
          facts: StackFacts.of({ hunks: [], links: [], imports: [] }),
          request: CheckRequest.of('npx tsc --noEmit', null),
          now: NOW,
        }),
        LATER,
      ),
    ).toBeNull();
  });

  it('is skipped at once for a change whose secret values were removed', () => {
    const begun = StackCheck.beginFor(
      stack(DIFF.redactedWith(['schema.ts'])),
      LATER,
    );

    expect(begun?.status).toBe('skipped');
    expect(begun?.skippedAt(LATER)).toEqual({
      code: 'secret-redacted',
      detail: null,
    });
    expect(begun?.claimableAt(LATER)).toBe(false);
    expect(begun && kinds(begun)).toContain('stack-check.checked');
  });

  it('plans its steps from its own stack only', () => {
    const check = waiting();

    expect(check.plannedFrom(stack())).toEqual(planned());
    expect(() =>
      check.plannedFrom(
        ChangeStack.startGeneration({
          id: ChangeStackId.of('stack-2'),
          origin: StackOrigin.run(RunId.of('run-1')),
          taskId: null,
          teamOfRun: TeamId.of('team_1'),
          trial: false,
          checkouts: 1,
          workspaceId: WorkspaceId.of('workspace-1'),
          owner: 'acme',
          repository: null,
          base: null,
          diff: DIFF,
          facts: StackFacts.of({ hunks: [], links: [], imports: [] }),
          request: null,
          now: NOW,
        }),
      ),
    ).toThrow(InvalidStackCheckError);
  });

  it('waits for a runner once the stack completes, and gives up after a while', () => {
    const check = waiting();

    expect(check.statusAt(LATER)).toBe('waiting');
    expect(
      check.statusAt(new Date(LATER.getTime() + WAITING_LIMIT_MS + 1)),
    ).toBe('skipped');
  });

  it('records what each layer’s check found', () => {
    const checked = checking().recordResult(
      RUNNER,
      planned(),
      [
        step(WHOLE_STEP, true),
        step('c1.l1', true),
        step('c1.l2', false, 'error TS2304'),
        step('c2.l1', true),
      ],
      LATER,
    );

    expect(checked.outcome?.status).toBe('checked');
    expect(checked.failedLayers()).toEqual(['c1.l2']);
  });

  it('says which repository’s stack it checked, and when that stack began', () => {
    const ready = ChangeStack.startGeneration({
      id: ChangeStackId.of('stack-3'),
      origin: StackOrigin.run(RunId.of('run-1')),
      taskId: null,
      teamOfRun: TeamId.of('team_1'),
      trial: false,
      checkouts: 2,
      workspaceId: WorkspaceId.of('workspace-1'),
      owner: 'acme',
      repository: 'api',
      base: null,
      diff: DIFF,
      facts: StackFacts.of({ hunks: [], links: [], imports: [] }),
      request: CheckRequest.of('npx tsc --noEmit', null),
      now: NOW,
    }).propose(
      [cohort('Invitations', [['h1', 'h2', 'h3', 'h4', 'h5']])],
      LATER,
    );
    const begun = StackCheck.beginFor(ready, LATER);

    if (!begun) {
      throw new Error('the ready stack began no check');
    }

    const checked = begun.claimedFor(RUNNER, ANY, LATER).recordResult(
      RUNNER,
      {
        steps: ready.checkSteps(ready.entries()),
        layers: ready.layers(),
        leftOut: [],
      },
      [step(WHOLE_STEP, true)],
      LATER,
    );
    const event = checked
      .pullEvents()
      .find((each): each is StackChecked => each instanceof StackChecked);

    expect(event?.stack.repository?.value).toBe('api');
    expect(event?.stack.startedAt).toEqual(NOW);
  });

  it('judges no layer where the finished change itself fails', () => {
    const checked = checking().recordResult(
      RUNNER,
      planned(),
      [step(WHOLE_STEP, false, 'error TS2304')],
      LATER,
    );

    expect(checked.outcome).toMatchObject({ status: 'checked', layers: [] });
    expect(checked.wholeFailed).toBe(true);
    expect(checked.skippedAt(LATER)).toBeNull();
  });

  it('does not blame a change that fails without the binary files the runner left out', () => {
    const left = { ...planned(), leftOut: ['key.bin', 'video.mp4'] };
    const failed = checking().recordResult(
      RUNNER,
      left,
      [step(WHOLE_STEP, false, 'ENOENT: key.bin')],
      LATER,
    );
    const passed = checking().recordResult(
      RUNNER,
      left,
      [step(WHOLE_STEP, true)],
      LATER,
    );

    expect(failed.wholeFailed).toBe(false);
    expect(failed.skippedAt(LATER)).toEqual({
      code: 'content-left-out',
      detail: 'key.bin\nvideo.mp4',
    });
    expect(passed.outcome?.status).toBe('checked');
  });

  it('knows which binary files of its stack the runner left out', () => {
    const binary = (path: string, more: Partial<DiffFile>): DiffFile => ({
      ...changed(path, 0),
      binary: true,
      ...more,
    });
    const check = waiting();
    const plannedOf = (files: DiffFile[]) =>
      check.plannedFrom(
        ChangeStack.startGeneration({
          id: check.stackId,
          origin: StackOrigin.run(RunId.of('run-1')),
          taskId: null,
          teamOfRun: TeamId.of('team_1'),
          trial: false,
          checkouts: 1,
          workspaceId: WorkspaceId.of('workspace-1'),
          owner: 'acme',
          repository: null,
          base: null,
          diff: Diff.of(files),
          facts: StackFacts.of({ hunks: [], links: [], imports: [] }),
          request: null,
          now: NOW,
        }),
      ).leftOut;

    expect(
      plannedOf([
        changed('app.ts', 1),
        binary('key.bin', {}),
        {
          ...binary('logo.png', { binaryPatch: 'GIT binary patch\n' }),
          hunks: changed('logo.png', 2).hunks,
        },
      ]),
    ).toEqual(['key.bin']);
  });

  it('rejects steps the stack does not have, a missing whole, and a second report', () => {
    const check = checking();

    expect(() =>
      check.recordResult(RUNNER, planned(), [step('nowhere', true)], LATER),
    ).toThrow(InvalidChangeStackError);
    expect(() =>
      check.recordResult(RUNNER, planned(), [step('c1.l1', true)], LATER),
    ).toThrow('checks nothing without checking the whole change');

    const checked = check.recordResult(
      RUNNER,
      planned(),
      [step(WHOLE_STEP, true)],
      LATER,
    );

    expect(() =>
      checked.recordResult(RUNNER, planned(), [step(WHOLE_STEP, true)], LATER),
    ).toThrow(InvalidStackCheckError);
    expect(() =>
      checked.skip(RUNNER, skipOf('working-copy-failed', null), LATER),
    ).toThrow(InvalidStackCheckError);
  });

  it('names each step it was told of that the stack does not have', () => {
    expect(() =>
      checking().recordResult(
        RUNNER,
        planned(),
        [step(WHOLE_STEP, true), step('c8.l1', true), step('c9.l1', true)],
        LATER,
      ),
    ).toThrow(
      'checks c8.l1, which is not a step of this stack; checks c9.l1, which is not a step of this stack',
    );
  });

  it('takes what it found of the whole change for a layer with no step of its own', () => {
    const only = LayerId.of('c1.l1');
    const whole = planned().steps.filter((each) => each.id === WHOLE_STEP);
    const checked = checking().recordResult(
      RUNNER,
      { steps: whole, layers: [only], leftOut: [] },
      [step(WHOLE_STEP, true, 'fine')],
      LATER,
    );

    expect(checked.outcome?.layers).toEqual([
      { ...step(WHOLE_STEP, true, 'fine'), step: only },
    ]);
  });

  it('keeps the end of a long output, and a duration in whole milliseconds that is never below zero', () => {
    const keptOf = (output: string, durationMs: number) => {
      const whole = checking().recordResult(
        RUNNER,
        planned(),
        [{ ...step(WHOLE_STEP, false), output, durationMs }],
        LATER,
      ).outcome?.whole;

      return [whole?.output, whole?.durationMs];
    };

    expect(keptOf(`cut${'x'.repeat(16_000)}`, 1200.6)).toEqual([
      'x'.repeat(16_000),
      1201,
    ]);
    expect(keptOf('', -5)).toEqual(['', 0]);
  });

  it('says why a runner could not check it, in its own words', () => {
    const skipped = checking().skip(
      RUNNER,
      skipOf('setup-failed', 'npm ci: no network'),
      LATER,
    );

    expect(skipped.statusAt(LATER)).toBe('skipped');
    expect(skipped.skippedAt(LATER)).toEqual({
      code: 'setup-failed',
      detail: 'npm ci: no network',
    });
  });

  it('blames nobody in particular where no runner ever claimed it', () => {
    const check = waiting();
    const late = new Date(LATER.getTime() + WAITING_LIMIT_MS + 1);

    expect(check.skippedAt(late)).toEqual({
      code: 'queue-timeout',
      detail: null,
    });
  });

  it('rejects a reason it does not know', () => {
    expect(() => skipOf('made-up', null)).toThrow(InvalidStackCheckError);
  });

  it('requests redrafting where the whole change builds but a layer does not', () => {
    const checked = checking().recordResult(
      RUNNER,
      planned(),
      [step(WHOLE_STEP, true), step('c1.l1', false, 'error')],
      LATER,
    );

    expect(checked.redrafting).toBe(true);
    expect(checked.pullEvents()).toMatchObject([
      { kind: 'stack-check.layers-failed', runner: RUNNER },
    ]);
  });

  it('takes the redrafted layers and waits to be checked afresh', () => {
    const redrafting = checking().recordResult(
      RUNNER,
      planned(),
      [step(WHOLE_STEP, true), step('c1.l1', false, 'error')],
      LATER,
    );
    redrafting.pullEvents();
    const entries = [{ hunk: HunkId.at(1), layer: LayerId.of('c1.l1') }];
    const redraftedAt = new Date(LATER.getTime() + 60_000);
    const again = redrafting.redrafted(entries, redraftedAt);

    expect(again.entries).toEqual(entries);
    expect(again.status).toBe('waiting');
    expect(again.redraftCount).toBe(1);
    expect(again.outcome).toBeNull();
    expect(again.waitingSince).toEqual(redraftedAt);
    expect(again.claim.attempts).toBe(0);
    expect(kinds(again)).toEqual(['stack-check.redrafted']);
  });

  it('retains the checked layers where redrafting stops', () => {
    const redrafting = checking().recordResult(
      RUNNER,
      planned(),
      [step(WHOLE_STEP, true), step('c1.l1', false, 'error')],
      LATER,
    );
    redrafting.pullEvents();

    const checked = redrafting.retainCheckedLayers(
      new Date('2026-10-02T09:30:00.000Z'),
    );

    expect(checked.statusAt(LATER)).toBe('checked');
    expect(kinds(checked)).toEqual(['stack-check.checked']);
  });

  it('names the runner that had it last, and none where nobody did', () => {
    const passed = checking().recordResult(
      RUNNER,
      planned(),
      [step(WHOLE_STEP, true), step('c1.l1', true)],
      LATER,
    );
    const skipped = checking().skip(
      RUNNER,
      skipOf('setup-failed', null),
      LATER,
    );
    const tooLate = new Date(LATER.getTime() + 2 * WAITING_LIMIT_MS);
    const expired = waiting().expireWait(tooLate);
    const lapsed = checking().expireWait(tooLate);

    expect(passed.pullEvents()).toMatchObject([
      { kind: 'stack-check.checked', runner: RUNNER },
    ]);
    expect(skipped.pullEvents()).toMatchObject([
      { kind: 'stack-check.checked', runner: RUNNER },
    ]);
    expect(expired.pullEvents()).toMatchObject([
      { kind: 'stack-check.checked', runner: null },
    ]);
    expect(lapsed.pullEvents()).toMatchObject([
      { kind: 'stack-check.checked', runner: RUNNER },
    ]);
  });

  it('names the runner whose lease ran out where no other could be provisioned', () => {
    const lapsed = checking();
    const at = new Date((lapsed.claim.leaseExpiresAt?.getTime() ?? 0) + 1000);
    const failed = lapsed
      .reservedFor(OTHER, PoolId.of('pool_burst'), at)
      .provisionFailed(
        OTHER,
        ProvisionFailure.of('not-allowed', 'the pool refused'),
        at,
      );

    expect(failed.pullEvents()).toMatchObject([
      { kind: 'stack-check.reservation-dropped', runner: OTHER },
      { kind: 'stack-check.checked', runner: RUNNER },
    ]);
  });

  it('redrafts at most once', () => {
    const failing = (check: StackCheck) =>
      check
        .claimedFor(RUNNER, ANY, LATER)
        .recordResult(
          RUNNER,
          planned(),
          [step(WHOLE_STEP, true), step('c1.l1', false, 'error')],
          LATER,
        );

    const again = failing(waiting()).redrafted(stack().entries(), LATER);

    expect(failing(again).redrafting).toBe(false);
  });

  it('does not come back in a state it could not have entered', () => {
    expect(() => rehydrated({ redraftCount: -1 })).toThrow(
      InconsistentStateError,
    );
    expect(rehydrated({}).statusAt(LATER)).toBe('waiting');
  });

  describe('coming from no run', () => {
    it('begins for a task', () => {
      const ready = stack();
      const check = StackCheck.begin({
        stackId: ready.id,
        runId: null,
        taskId: TaskId.of('task-1'),
        teamId: null,
        trial: false,
        workspaceId: ready.workspaceId,
        request: CheckRequest.of('npx tsc --noEmit', null),
        stack: RepositoryStack.of({ repository: null, startedAt: LATER }),
        entries: ready.entries(),
        now: LATER,
      });

      expect(check.runId).toBeNull();
    });

    it('is refused when it belongs to no task', () => {
      const ready = stack();

      expect(() =>
        StackCheck.begin({
          stackId: ready.id,
          runId: null,
          taskId: null,
          teamId: TeamId.of('team_1'),
          trial: false,
          workspaceId: ready.workspaceId,
          request: CheckRequest.of('npx tsc --noEmit', null),
          stack: RepositoryStack.of({ repository: null, startedAt: LATER }),
          entries: ready.entries(),
          now: LATER,
        }),
      ).toThrow(InvalidStackCheckError);
    });

    it('is stored state nobody can load when it belongs to both a task and a team, or to neither', () => {
      const refused =
        'must belong to either a task or, without a task, to a team';

      expect(() => rehydrated({ taskId: TaskId.of('task_1') })).toThrow(
        refused,
      );
      expect(() => rehydrated({ teamId: null })).toThrow(refused);
    });

    it('is stored state nobody can load when it belongs to no task', () => {
      expect(() => rehydrated({ runId: null })).toThrow(InconsistentStateError);
    });
  });

  describe('claiming it for a runner', () => {
    it('waits to be claimed once the stack completes', () => {
      expect(waiting().claimableAt(LATER)).toBe(true);
    });

    it('keeps the claim against a second runner until the lease runs out', () => {
      const leased = waiting().claimedFor(RUNNER, ANY, LATER);

      expect(leased.claimableAt(LATER)).toBe(false);
      expect(() => leased.claimedFor(OTHER, ANY, LATER)).toThrow(
        InvalidStackCheckError,
      );
    });

    it('lets another runner claim it once the lease runs out', () => {
      const leased = waiting().claimedFor(RUNNER, ANY, LATER);
      const expired = new Date(
        (leased.claim.leaseExpiresAt?.getTime() ?? 0) + 1000,
      );

      expect(leased.claimableAt(expired)).toBe(true);
      expect(leased.claimedFor(OTHER, ANY, expired).claim.claimedBy).toEqual(
        OTHER,
      );
    });

    it('lets go of the runner whose lease ran out once another claims it', () => {
      const leased = checking();
      const expired = new Date(
        (leased.claim.leaseExpiresAt?.getTime() ?? 0) + 1000,
      );

      expect(leased.claimedFor(OTHER, ANY, expired).pullEvents()).toEqual([
        new StackCheckLeaseReleased(leased.id, RUNNER),
      ]);
      expect(leased.claimedFor(RUNNER, ANY, expired).pullEvents()).toEqual([]);
    });

    it('counts every claim and stops handing it out', () => {
      let check = waiting();
      let at = LATER;

      for (let round = 0; round < MAX_ATTEMPTS; round += 1) {
        check = check.claimedFor(RUNNER, ANY, at);
        at = new Date((check.claim.leaseExpiresAt?.getTime() ?? 0) + 1000);
      }

      expect(check.claim.attempts).toBe(MAX_ATTEMPTS);
      expect(check.claimableAt(at)).toBe(false);
    });

    it('is not there to claim once nobody checked it in time', () => {
      expect(
        waiting().claimableAt(new Date(LATER.getTime() + WAITING_LIMIT_MS + 1)),
      ).toBe(false);
    });

    it('rejects a runner that does not answer to where it is placed', () => {
      const placed = StackCheck.begin({
        stackId: ChangeStackId.of('stack-1'),
        runId: RunId.of('run-1'),
        taskId: null,
        teamId: TeamId.of('team_1'),
        trial: false,
        workspaceId: WorkspaceId.of('workspace-1'),
        request: CheckRequest.of(
          'npx tsc --noEmit',
          null,
          RunnerPlacement.of(['vpc-internal']),
        ),
        stack: RepositoryStack.of({ repository: null, startedAt: LATER }),
        entries: [],
        now: LATER,
      });
      const laptop = RunnerOffer.of(['laptop']);

      expect(placed.claimableBy(RUNNER, laptop, LATER)).toBe(false);
      expect(() => placed.claimedFor(RUNNER, laptop, LATER)).toThrow(
        InvalidStackCheckError,
      );
      expect(
        placed.claimedFor(RUNNER, RunnerOffer.of(['vpc-internal']), LATER).claim
          .claimedBy,
      ).toEqual(RUNNER);
    });

    it('is being checked only by the runner with its lease', () => {
      const check = checking();
      const expired = new Date(
        (check.claim.leaseExpiresAt?.getTime() ?? 0) + 1000,
      );

      expect(check.beingCheckedBy(RUNNER, LATER)).toBe(true);
      expect(check.beingCheckedBy(OTHER, LATER)).toBe(false);
      expect(check.beingCheckedBy(RUNNER, expired)).toBe(false);
    });

    it('takes what was found only from the runner with the lease', () => {
      const check = checking();

      expect(() =>
        check.recordResult(OTHER, planned(), [step(WHOLE_STEP, true)], LATER),
      ).toThrow(StackCheckNotLeasedError);
      expect(() =>
        check.skip(OTHER, skipOf('working-copy-failed', null), LATER),
      ).toThrow(StackCheckNotLeasedError);
      expect(() =>
        waiting().recordResult(
          RUNNER,
          planned(),
          [step(WHOLE_STEP, true)],
          LATER,
        ),
      ).toThrow(StackCheckNotLeasedError);
      expect(() =>
        waiting().skip(RUNNER, skipOf('working-copy-failed', null), LATER),
      ).toThrow(StackCheckNotLeasedError);
    });

    it('drops the claim once the check is recorded or skipped', () => {
      const leased = waiting().claimedFor(RUNNER, ANY, LATER);

      expect(
        leased.recordResult(RUNNER, planned(), [step(WHOLE_STEP, true)], LATER)
          .claim.claimedBy,
      ).toBeNull();
      expect(
        leased.skip(RUNNER, skipOf('working-copy-failed', null), LATER).claim
          .claimedBy,
      ).toBeNull();
    });
  });

  describe('renewing the lease of the runner checking it', () => {
    const leaseOf = (check: StackCheck) =>
      check.claim.leaseExpiresAt?.getTime() ?? 0;

    it('renews the lease of the runner past the first lease period', () => {
      const check = checking();
      const nearlyExpired = new Date(leaseOf(check) - 1000);
      const renewed = check.renewedFor(RUNNER, nearlyExpired);
      const pastFirstLease = new Date(leaseOf(check) + 1000);

      expect(leaseOf(renewed)).toBeGreaterThan(leaseOf(check));
      expect(renewed.beingCheckedBy(RUNNER, pastFirstLease)).toBe(true);
      expect(renewed.claimableAt(pastFirstLease)).toBe(false);
      expect(renewed.claim.attempts).toBe(check.claim.attempts);
      expect(renewed.pullEvents()).toEqual([]);
    });

    it('is renewed only by the runner with the lease', () => {
      const check = checking();
      const expired = new Date(leaseOf(check) + 1000);

      expect(() => check.renewedFor(OTHER, LATER)).toThrow(
        StackCheckNotLeasedError,
      );
      expect(() => check.renewedFor(RUNNER, expired)).toThrow(
        StackCheckNotLeasedError,
      );
      expect(() => waiting().renewedFor(RUNNER, LATER)).toThrow(
        StackCheckNotLeasedError,
      );
    });

    it('is not renewed once the check was recorded or skipped', () => {
      const check = checking();
      const recorded = check.recordResult(
        RUNNER,
        planned(),
        [step(WHOLE_STEP, true)],
        LATER,
      );
      const skipped = check.skip(
        RUNNER,
        skipOf('working-copy-failed', null),
        LATER,
      );

      expect(recorded.checkableAt(LATER)).toBe(false);
      expect(skipped.checkableAt(LATER)).toBe(false);
      expect(() => recorded.renewedFor(RUNNER, LATER)).toThrow(
        InvalidStackCheckError,
      );
      expect(() => skipped.renewedFor(RUNNER, LATER)).toThrow(
        InvalidStackCheckError,
      );
    });

    it('keeps being renewed past the hour while its runner has the lease', () => {
      const check = waiting().claimedFor(
        RUNNER,
        ANY,
        new Date(WAIT_EXPIRED.getTime() - 60_000),
      );

      const renewed = check.renewedFor(RUNNER, WAIT_EXPIRED);
      const pastFirstLease = new Date(leaseOf(check) + 1000);

      expect(check.statusAt(WAIT_EXPIRED)).toBe('waiting');
      expect(check.checkableAt(WAIT_EXPIRED)).toBe(true);
      expect(renewed.beingCheckedBy(RUNNER, pastFirstLease)).toBe(true);
      expect(renewed.waitExpiredAt(pastFirstLease)).toBe(false);
      expect(() => renewed.renewedFor(RUNNER, pastFirstLease)).not.toThrow();
    });

    it('still takes what was found past the hour while its runner has the lease', () => {
      const check = waiting().claimedFor(
        RUNNER,
        ANY,
        new Date(WAIT_EXPIRED.getTime() - 60_000),
      );

      const recorded = check.recordResult(
        RUNNER,
        planned(),
        [step(WHOLE_STEP, true)],
        WAIT_EXPIRED,
      );

      expect(recorded.status).toBe('checked');
      expect(recorded.statusAt(WAIT_EXPIRED)).toBe('checked');
    });

    it('is skipped as a queue timeout once its runner’s lease expires past the hour', () => {
      const check = waiting().claimedFor(
        RUNNER,
        ANY,
        new Date(WAIT_EXPIRED.getTime() - 60_000),
      );
      const expired = new Date(leaseOf(check));

      expect(check.statusAt(expired)).toBe('skipped');
      expect(check.checkableAt(expired)).toBe(false);
      expect(check.waitExpiredAt(expired)).toBe(true);
      expect(() => check.renewedFor(RUNNER, expired)).toThrow(
        InvalidStackCheckError,
      );
      expect(() =>
        check.recordResult(
          RUNNER,
          planned(),
          [step(WHOLE_STEP, true)],
          expired,
        ),
      ).toThrow(InvalidStackCheckError);
      expect(check.expireWait(expired).skippedAt(expired)).toEqual({
        code: 'queue-timeout',
        detail: null,
      });
    });
  });

  describe('leasing it for as long as a check may be leased', () => {
    const renewedUntil = (check: StackCheck, until: Date): StackCheck => {
      let renewed = check;
      for (
        let at = LATER.getTime() + 5 * 60_000;
        at < until.getTime();
        at += 5 * 60_000
      ) {
        renewed = renewed.renewedFor(RUNNER, new Date(at));
      }
      return renewed.renewedFor(RUNNER, until);
    };
    const ceiling = new Date(LATER.getTime() + MAX_LEASE_MS);
    const justBefore = new Date(ceiling.getTime() - 1000);

    it('keeps its runner renewing up to the ceiling', () => {
      const renewed = renewedUntil(checking(), justBefore);

      expect(renewed.claim.claimedAt).toEqual(LATER);
      expect(renewed.beingCheckedBy(RUNNER, justBefore)).toBe(true);
      expect(renewed.statusAt(justBefore)).toBe('waiting');
    });

    it('releases a runner that keeps renewing past the ceiling and expires it as a queue timeout', () => {
      const renewed = renewedUntil(checking(), justBefore);

      expect(renewed.claim.leaseExpiresAt?.getTime()).toBeGreaterThan(
        ceiling.getTime(),
      );
      expect(renewed.beingCheckedBy(RUNNER, ceiling)).toBe(false);
      expect(renewed.statusAt(ceiling)).toBe('skipped');
      expect(renewed.checkableAt(ceiling)).toBe(false);
      expect(() => renewed.renewedFor(RUNNER, ceiling)).toThrow(
        InvalidStackCheckError,
      );
      expect(() =>
        renewed.recordResult(
          RUNNER,
          planned(),
          [step(WHOLE_STEP, true)],
          ceiling,
        ),
      ).toThrow(InvalidStackCheckError);
      expect(renewed.waitExpiredAt(ceiling)).toBe(true);
      expect(renewed.expireWait(ceiling).skippedAt(ceiling)).toEqual({
        code: 'queue-timeout',
        detail: null,
      });
    });

    it('does not renew the claim itself past the ceiling', () => {
      const claim = checking().claim;

      expect(() => claim.renewed(justBefore)).not.toThrow();
      expect(() => claim.renewed(ceiling)).toThrow(InconsistentStateError);
    });

    it('rejects a claim stored with no time it was claimed', () => {
      expect(() =>
        RunnerClaim.rehydrate({
          claimedBy: RUNNER,
          attempts: 1,
          leaseExpiresAt: ceiling,
          claimedAt: null,
        }),
      ).toThrow(InconsistentStateError);
    });
  });

  describe('being unclaimed when its runner could not take it', () => {
    it('waits to be claimed again at once, the claim not counted', () => {
      const unclaimed = waiting()
        .claimedFor(RUNNER, ANY, LATER)
        .unclaimedBy(RUNNER, LATER);

      expect(unclaimed.claim.claimedBy).toBeNull();
      expect(unclaimed.claim.attempts).toBe(0);
      expect(unclaimed.claimableAt(LATER)).toBe(true);
      expect(unclaimed.pullEvents().map((each) => each.kind)).toEqual([
        'stack-check.unclaimed',
      ]);
    });

    it('is unclaimed only by the runner with the lease', () => {
      const leased = waiting().claimedFor(RUNNER, ANY, LATER);

      expect(() => leased.unclaimedBy(OTHER, LATER)).toThrow(
        StackCheckNotLeasedError,
      );
      expect(() => waiting().unclaimedBy(RUNNER, LATER)).toThrow(
        StackCheckNotLeasedError,
      );
    });
  });

  describe('storing why it was skipped', () => {
    it('takes back a skip no runner could have reported', () => {
      expect(
        parseStoredSkip('provision-failed', 'http-error: answered 503', 5),
      ).toEqual({
        code: 'provision-failed',
        detail: 'http-error: answered 503',
        attempts: 5,
      });
    });

    it('takes back a skip for a check nobody claimed in time', () => {
      expect(parseStoredSkip('queue-timeout', null, null)).toEqual({
        code: 'queue-timeout',
        detail: null,
      });
    });

    it('takes back a reported skip as a runner reported it', () => {
      expect(
        parseStoredSkip('working-copy-failed', '  disk full  ', null),
      ).toEqual({
        code: 'working-copy-failed',
        detail: 'disk full',
      });
      expect(() => parseStoredSkip('made-up', null, null)).toThrow(
        InvalidStackCheckError,
      );
    });

    it('takes back a skip for content the runner left out, which no runner may report', () => {
      expect(parseStoredSkip('content-left-out', 'key.bin', null)).toEqual({
        code: 'content-left-out',
        detail: 'key.bin',
      });
      expect(() => skipOf('content-left-out', null)).toThrow(
        InvalidStackCheckError,
      );
    });

    it('never lets a runner say no runner could be provisioned', () => {
      expect(() => skipOf('provision-failed', null)).toThrow(
        InvalidStackCheckError,
      );
    });

    it('says how many attempts failed and what the last one was', () => {
      expect(provisionFailed(HTTP_ERROR, 5)).toEqual({
        code: 'provision-failed',
        detail: 'http-error: answered 503',
        attempts: 5,
      });
    });
  });

  describe('provisioning a runner for it', () => {
    it('reserves a waiting check for the runner a pool is requested to start', () => {
      const reserved = waiting().reservedFor(
        RUNNER,
        PoolId.of('pool_burst'),
        LATER,
      );

      expect(reserved.reservation?.runner).toEqual(RUNNER);
      expect(reserved.reservation?.pool.value).toBe('pool_burst');
      expect(reserved.reservation?.until).toEqual(RESERVED_UNTIL);
      expect(reserved.isReservedAt(LATER)).toBe(true);
    });

    it('reserves only a check still waiting for a runner to be provisioned', () => {
      const reserved = waiting().reservedFor(
        RUNNER,
        PoolId.of('pool_burst'),
        LATER,
      );
      const claimed = waiting().claimedFor(RUNNER, ANY, LATER);
      const skipped = checking().skip(
        RUNNER,
        skipOf('working-copy-failed', null),
        LATER,
      );

      expect(reserved.provisionableAt(LATER)).toBe(false);
      expect(claimed.provisionableAt(LATER)).toBe(false);
      expect(skipped.provisionableAt(LATER)).toBe(false);
      expect(() =>
        reserved.reservedFor(OTHER, PoolId.of('pool_burst'), LATER),
      ).toThrow(InvalidStackCheckError);
      expect(() =>
        claimed.reservedFor(OTHER, PoolId.of('pool_burst'), LATER),
      ).toThrow(InvalidStackCheckError);
      expect(() =>
        skipped.reservedFor(OTHER, PoolId.of('pool_burst'), LATER),
      ).toThrow(InvalidStackCheckError);
    });

    it('is hidden from every runner but the one reserved while the reservation is active', () => {
      const reserved = waiting().reservedFor(
        RUNNER,
        PoolId.of('pool_burst'),
        LATER,
      );

      expect(reserved.claimableAt(LATER)).toBe(false);
      expect(reserved.claimableAt(LATER, OTHER)).toBe(false);
      expect(reserved.claimableAt(LATER, RUNNER)).toBe(true);
      expect(() => reserved.claimedFor(OTHER, ANY, LATER)).toThrow(
        InvalidStackCheckError,
      );
    });

    it('lets any runner claim it once the reservation expires', () => {
      const reserved = waiting().reservedFor(
        RUNNER,
        PoolId.of('pool_burst'),
        LATER,
      );

      expect(reserved.reservationExpiredAt(LATER)).toBe(false);
      expect(reserved.reservationExpiredAt(RESERVED_UNTIL)).toBe(true);
      expect(reserved.claimableAt(RESERVED_UNTIL, OTHER)).toBe(true);
      expect(
        reserved.claimedFor(OTHER, ANY, RESERVED_UNTIL).claim.claimedBy,
      ).toEqual(OTHER);
    });

    it('releases the reserved runner when another claims it after the reservation expired', () => {
      const taken = waiting()
        .reservedFor(RUNNER, PoolId.of('pool_burst'), LATER)
        .claimedFor(OTHER, ANY, RESERVED_UNTIL);

      expect(taken.reservation).toBeNull();
      expect(taken.pullEvents()).toEqual([
        new StackCheckReservationDropped(
          StackCheckId.first(ChangeStackId.of('stack-1')),
          WorkspaceId.of('workspace-1'),
          RUNNER,
        ),
      ]);
    });

    it('drops the reservation once its runner claims it', () => {
      const claimed = waiting()
        .reservedFor(RUNNER, PoolId.of('pool_burst'), LATER)
        .claimedFor(RUNNER, ANY, LATER);

      expect(claimed.reservation).toBeNull();
      expect(claimed.claim.claimedBy).toEqual(RUNNER);
      expect(claimed.reservationExpiredAt(RESERVED_UNTIL)).toBe(false);
      expect(kinds(claimed)).toEqual([]);
    });

    it('drops the reservation when the pool could not take it', () => {
      const check = waiting();
      const unreserved = check
        .reservedFor(RUNNER, PoolId.of('pool_burst'), LATER)
        .unreservedFor(RUNNER);

      expect(unreserved.reservation).toBeNull();
      expect(kinds(unreserved)).toEqual(['stack-check.reservation-dropped']);
      expect(unreserved.provisioning.attempts).toBe(0);
      expect(unreserved.provisionableAt(LATER)).toBe(true);
      expect(check.unreservedFor(RUNNER)).toBe(check);
    });

    it('keeps the reservation when another runner drops it', () => {
      const reserved = waiting().reservedFor(
        RUNNER,
        PoolId.of('pool_burst'),
        LATER,
      );

      expect(reserved.unreservedFor(OTHER)).toBe(reserved);
    });

    it('schedules a retry after a failed provision and drops the reservation', () => {
      const failed = failedAgain(waiting());

      expect(failed.reservation).toBeNull();
      expect(failed.provisioning.attempts).toBe(1);
      expect(failed.statusAt(LATER)).toBe('waiting');
      expect(failed.provisionableAt(LATER)).toBe(false);
      expect(failed.provisionableAt(new Date(LATER.getTime() + 5_000))).toBe(
        true,
      );
      expect(kinds(failed)).toEqual(['stack-check.reservation-dropped']);
    });

    it('is skipped as provision-failed after the fifth failed provision', () => {
      let check = waiting();

      for (let attempt = 1; attempt <= 4; attempt += 1) {
        check = failedAgain(
          check,
          ProvisionFailure.of('unreachable', 'connect ECONNREFUSED'),
        );
      }

      expect(check.statusAt(LATER)).toBe('waiting');
      expect(kinds(check)).toEqual(
        Array(4).fill('stack-check.reservation-dropped'),
      );

      const skipped = failedAgain(check);

      expect(skipped.status).toBe('skipped');
      expect(skipped.skippedAt(LATER)).toEqual({
        code: 'provision-failed',
        detail: 'http-error: answered 503',
        attempts: 5,
      });
      expect(kinds(skipped)).toEqual([
        'stack-check.reservation-dropped',
        'stack-check.checked',
      ]);
      expect(skipped.provisionFailed(RUNNER, HTTP_ERROR, LATER)).toBe(skipped);
    });

    it('counts no failure another runner reports', () => {
      const reserved = waiting().reservedFor(
        RUNNER,
        PoolId.of('pool_burst'),
        LATER,
      );

      expect(reserved.provisionFailed(OTHER, HTTP_ERROR, LATER)).toBe(reserved);
    });

    it('counts no failure while a runner has its lease', () => {
      const leased = rehydrated({
        stage: {
          kind: 'waiting',
          assignment: RunnerAssignment.of({
            claim: RunnerClaim.rehydrate({
              claimedBy: OTHER,
              attempts: 1,
              leaseExpiresAt: new Date(LATER.getTime() + 10 * 60_000),
              claimedAt: LATER,
            }),
            reservation: RunnerReservation.from(
              RUNNER,
              PoolId.of('pool_burst'),
              LATER,
            ),
            provisioning: Provisioning.none(),
          }),
        },
      });

      expect(leased.provisionFailed(RUNNER, HTTP_ERROR, LATER)).toBe(leased);
    });

    it('only drops the reservation when the pool fails it past the hour', () => {
      const failed = waiting()
        .reservedFor(RUNNER, PoolId.of('pool_burst'), LATER)
        .provisionFailed(RUNNER, HTTP_ERROR, WAIT_EXPIRED);

      expect(failed.reservation).toBeNull();
      expect(failed.provisioning.attempts).toBe(0);
      expect(failed.status).toBe('waiting');
      expect(kinds(failed)).toEqual(['stack-check.reservation-dropped']);
    });

    it('comes back skipped as provision-failed', () => {
      const skip = parseStoredSkip(
        'provision-failed',
        'http-error: answered 503',
        5,
      );
      const check = rehydrated({
        stage: {
          kind: 'skipped',
          outcome: {
            status: 'skipped',
            skip,
            whole: null,
            layers: [],
            checkedAt: LATER,
          },
          history: { attempts: 0, provisioning: Provisioning.none() },
        },
        version: 1,
      });

      expect(check.skippedAt(LATER)).toEqual(skip);
    });

    it('starts provisioning afresh once its layers are redrafted', () => {
      const redrafting = failedAgain(waiting())
        .reservedFor(RUNNER, PoolId.of('pool_burst'), RESERVED_UNTIL)
        .claimedFor(RUNNER, ANY, RESERVED_UNTIL)
        .recordResult(
          RUNNER,
          planned(),
          [step(WHOLE_STEP, true), step('c1.l1', false, 'error')],
          RESERVED_UNTIL,
        );

      const again = redrafting.redrafted(stack().entries(), RESERVED_UNTIL);

      expect(again.reservation).toBeNull();
      expect(again.provisioning.attempts).toBe(0);
      expect(again.provisionableAt(RESERVED_UNTIL)).toBe(true);
    });
  });

  describe('expiring a check nobody claimed in time', () => {
    it('expires its wait only once it has waited past the hour with no active lease', () => {
      const leased = waiting().claimedFor(
        RUNNER,
        ANY,
        new Date(LATER.getTime() + WAITING_LIMIT_MS - 1),
      );

      expect(waiting().waitExpiredAt(LATER)).toBe(false);
      expect(waiting().waitExpiredAt(WAIT_EXPIRED)).toBe(true);
      expect(leased.waitExpiredAt(WAIT_EXPIRED)).toBe(false);
      expect(
        checking()
          .skip(RUNNER, skipOf('working-copy-failed', null), LATER)
          .waitExpiredAt(WAIT_EXPIRED),
      ).toBe(false);
    });

    it('is skipped as a queue timeout, and drops any reservation', () => {
      const expired = waiting()
        .reservedFor(RUNNER, PoolId.of('pool_burst'), LATER)
        .expireWait(WAIT_EXPIRED);

      expect(expired.status).toBe('skipped');
      expect(expired.reservation).toBeNull();
      expect(expired.skippedAt(WAIT_EXPIRED)).toEqual({
        code: 'queue-timeout',
        detail: null,
      });
      expect(kinds(expired)).toEqual([
        'stack-check.reservation-dropped',
        'stack-check.checked',
      ]);
    });

    it('releases no runner where none was reserved for it', () => {
      expect(kinds(waiting().expireWait(WAIT_EXPIRED))).toEqual([
        'stack-check.checked',
      ]);
    });

    it('does not expire a check whose wait has not expired', () => {
      expect(() => waiting().expireWait(LATER)).toThrow(InvalidStackCheckError);
    });
  });

  describe('deleting it with its task', () => {
    it('releases the runner reserved for it', () => {
      const deleted = waiting()
        .reservedFor(RUNNER, PoolId.of('pool_burst'), LATER)
        .delete();

      expect(deleted.reservation).toBeNull();
      expect(deleted.pullEvents()).toEqual([
        new StackCheckReservationDropped(
          StackCheckId.first(ChangeStackId.of('stack-1')),
          WorkspaceId.of('workspace-1'),
          RUNNER,
        ),
      ]);
    });

    it('releases nobody where no runner was reserved for it', () => {
      expect(kinds(waiting().delete())).toEqual([]);
    });

    it('releases the runner that was checking it, also when its lease ran out', () => {
      const deleted = checking().delete();

      expect(deleted.claim.claimedBy).toBeNull();
      expect(deleted.pullEvents()).toEqual([
        new LeasedStackCheckDeleted(
          StackCheckId.first(ChangeStackId.of('stack-1')),
          RUNNER,
        ),
      ]);
    });
  });
});

describe('StackCheck, rechecked', () => {
  const trialCheck = () => {
    const ready = stack();
    const check = StackCheck.begin({
      stackId: ready.id,
      runId: ready.runId,
      taskId: null,
      teamId: TeamId.of('team_1'),
      trial: true,
      workspaceId: ready.workspaceId,
      request: CheckRequest.of('npx tsc --noEmit', null),
      stack: RepositoryStack.of({ repository: null, startedAt: LATER }),
      entries: ready.entries(),
      now: LATER,
    }).claimedFor(RUNNER, ANY, LATER);

    check.pullEvents();
    return check;
  };

  const passedOnce = () => {
    const checked = trialCheck().recordResult(
      RUNNER,
      planned(),
      [step(WHOLE_STEP, true), step('c1.l1', true)],
      LATER,
    );

    checked.pullEvents();
    return checked;
  };

  it('checks a trial’s change again, from scratch, under the same request and layers, and leaves the first check as it was', () => {
    const first = passedOnce();
    const again = first.rechecking(WAIT_EXPIRED);

    expect(again.recheck).toBe(true);
    expect(again.stackId.equals(first.stackId)).toBe(true);
    expect(again.status).toBe('waiting');
    expect(again.outcome).toBeNull();
    expect(again.waitingSince).toEqual(WAIT_EXPIRED);
    expect(again.request.command).toBe(first.request.command);
    expect(again.entries).toEqual(first.entries);
    expect(again.claimableAt(WAIT_EXPIRED)).toBe(true);
    expect(first.status).toBe('checked');
  });

  it('says what the recheck found as a recheck, and never requests to redraft the stack', () => {
    const again = passedOnce().rechecking(LATER).claimedFor(OTHER, ANY, LATER);
    again.pullEvents();
    const found = again.recordResult(
      OTHER,
      planned(),
      [step(WHOLE_STEP, true), step('c1.l1', false)],
      LATER,
    );

    expect(found.status).toBe('checked');
    expect(
      found.pullEvents().map((event) => ({
        kind: event.kind,
        recheck:
          'checkId' in event && event.checkId instanceof StackCheckId
            ? event.checkId.recheck
            : undefined,
      })),
    ).toEqual([{ kind: 'stack-check.checked', recheck: true }]);
  });

  it('never requests to redraft a trial’s stack, which no person reads, and passes on the whole change', () => {
    const found = trialCheck().recordResult(
      RUNNER,
      planned(),
      [step(WHOLE_STEP, true), step('c1.l1', false)],
      LATER,
    );

    expect(found.status).toBe('checked');
    expect(found.wholeFailed).toBe(false);
    expect(found.pullEvents().map((event) => event.kind)).toEqual([
      'stack-check.checked',
    ]);
  });

  it('is recheckable only as a trial’s first check that found something', () => {
    expect(passedOnce().recheckable).toBe(true);
    expect(trialCheck().recheckable).toBe(false);
    expect(passedOnce().rechecking(LATER).recheckable).toBe(false);
  });

  it('rechecks only a trial’s change whose first check found something, and only once', () => {
    expect(() => trialCheck().rechecking(LATER)).toThrow(
      InvalidStackCheckError,
    );
    expect(() =>
      checking()
        .recordResult(RUNNER, planned(), [step(WHOLE_STEP, true)], LATER)
        .rechecking(LATER),
    ).toThrow(InvalidStackCheckError);
    expect(() => passedOnce().rechecking(LATER).rechecking(LATER)).toThrow(
      InvalidStackCheckError,
    );
  });

  it('does not come back as a recheck of a task’s change, or as one that redrafted', () => {
    expect(() => rehydrated({ recheck: true })).toThrow(InconsistentStateError);
    expect(() =>
      rehydrated({ recheck: true, trial: true, redraftCount: 1 }),
    ).toThrow(InconsistentStateError);
    expect(rehydrated({ recheck: true, trial: true }).recheck).toBe(true);
  });
});
