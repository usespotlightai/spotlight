import { ChangeStack } from '@change-review/domain/aggregates/change-stack.aggregate';
import { ChangeStackFailed } from '@change-review/domain/events/change-stack-failed.event';
import { GenerationRefusedError } from '@change-review/domain/exceptions/generation-refused.error';
import { heldTwinsOf } from '@change-review/domain/services/held-stacks';
import { ChangeStackId } from '@change-review/domain/value-objects/change-stack-id.vo';
import { SessionFailure } from '@change-review/domain/value-objects/session-failure.vo';
import { StackOrigin } from '@change-review/domain/value-objects/stack-origin.vo';
import { StackProblem } from '@change-review/domain/value-objects/stack-problem.vo';
import {
  draftedStack,
  heldStack,
} from '@change-review/testing/held-stacks.fake-spec';
import { present } from '@shared-kernel/domain/present.fake-spec';
import {
  JOB_LEASE_MS,
  MAX_JOB_ATTEMPTS,
  MAX_WAIT_MS,
} from '@shared-kernel/domain/value-objects/pending-job.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const NOON = new Date(Date.UTC(2026, 11, 3, 12));

const later = (ms: number): Date => new Date(NOON.getTime() + ms);

const RUN_FAILED = SessionFailure.of('run-failed');

const failed = () => heldStack('stack').want().stopUndrafted(NOON);

const asked = () => failed().generateAgain().leaseJob(NOON);

const tooLarge = () =>
  ChangeStack.tooLarge({
    id: ChangeStackId.of('large'),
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
    now: NOON,
  });

describe('a change stack a person generates again', () => {
  it('is drafted at once, in a session of a number that was never used', () => {
    const again = failed().generateAgain();

    expect(again).toMatchObject({
      state: 'generating',
      held: false,
      failure: null,
      completedAt: null,
      hasPendingJob: true,
    });
    expect(again.job.isDue(NOON)).toBe(true);
    expect(again.job.waitingSince).toBeNull();
    expect(asked().draftingRound().attempt).toBe(MAX_JOB_ATTEMPTS + 1);
  });

  it.each([
    ['gives nothing', RUN_FAILED],
    ['would fail again', SessionFailure.of('no-harness')],
  ])('fails when its one session %s, and can be asked again', (_, failure) => {
    const over = asked().settleUndrafted(failure, NOON);

    expect(over).toMatchObject({ state: 'failed', failure: 'not-generated' });
    expect(over.generateAgain().leaseJob(NOON).draftingRound().attempt).toBe(
      MAX_JOB_ATTEMPTS + 2,
    );
  });

  it('fails when its one draft breaks the rules, also after a server was lost', () => {
    const problems = [StackProblem.shape('leaves h1 out')];
    const lost = asked().leaseJob(later(JOB_LEASE_MS));

    expect(asked().retryForBrokenRules(problems, NOON).failure).toBe(
      'broke-rules',
    );
    expect(lost.settleUndrafted(RUN_FAILED, NOON).state).toBe('failed');
    expect(lost.retryForBrokenRules(problems, NOON).state).toBe('failed');
  });

  it('goes on with the same session after a lost server and after an error', () => {
    const round = asked().draftingRound();
    const lost = asked().leaseJob(later(JOB_LEASE_MS));
    const retried = asked().scheduleRetry(NOON).leaseJob(later(JOB_LEASE_MS));

    expect(lost.draftingRound().equals(round)).toBe(true);
    expect(retried.draftingRound().equals(round)).toBe(true);
  });

  it('stops once it waited for a day, and says so', () => {
    const waits = asked().waitJob(NOON).waitJob(later(MAX_WAIT_MS));

    expect(waits.jobExhausted).toBe(true);
    expect(waits.deadLetter(later(MAX_WAIT_MS)).failure).toBe(
      'no-draft-in-time',
    );
  });

  it('is not mended by more sessions once it is ready', () => {
    const ready = draftedStack(failed().generateAgain());

    expect(ready.state).toBe('ready');
    expect(ready.mayLeadToSessions).toBe(false);
    expect(ready.requestRedraft()).toBe(ready);
    expect(draftedStack(heldStack('other')).mayLeadToSessions).toBe(true);
  });

  it('passes on with its layers that they lead to no more sessions, through every copy', () => {
    const copyOf = (twin: ChangeStack, id: string) =>
      heldStack(id).want().leaseJob(NOON).copiedFrom(twin, NOON);
    const asPerson = draftedStack(failed().generateAgain());
    const copy = present(copyOf(asPerson, 'copy'));
    const next = present(copyOf(copy, 'next'));

    for (const each of [copy, next]) {
      expect(each.state).toBe('ready');
      expect(each.mayLeadToSessions).toBe(false);
      expect(each.requestRedraft()).toBe(each);
      expect(heldTwinsOf(each, [heldStack('held')])).toEqual([]);
    }
    expect(
      copyOf(draftedStack(heldStack('own')), 'other')?.mayLeadToSessions,
    ).toBe(true);
  });

  it('passes it on to the next change stack that keeps its layers', () => {
    const previous = draftedStack(failed().generateAgain());
    const next = heldStack('next', { after: [previous] }).want();

    expect(next.reusedFrom(previous, NOON)?.mayLeadToSessions).toBe(false);
  });

  it('is refused unless it failed, and when the change is too large or belongs to a replay', () => {
    for (const [stack, reason] of [
      [heldStack('held'), /already generating/],
      [failed().generateAgain(), /already generating/],
      [draftedStack(heldStack('ready')), /is ready/],
      [tooLarge(), /too large/],
      [
        heldStack('trial', { trial: true }).want().stopUndrafted(NOON),
        /belongs to a replay/,
      ],
    ] as const) {
      expect(() => stack.generateAgain()).toThrow(GenerationRefusedError);
      expect(() => stack.generateAgain()).toThrow(reason);
    }
  });
});

describe('a change stack that fails', () => {
  it('says so once, and one that is too large says that instead', () => {
    const failures = (stack: ChangeStack) =>
      stack
        .pullEvents()
        .filter((each) => each instanceof ChangeStackFailed)
        .map((each) => each.stackId.value);

    expect(failures(failed())).toEqual(['stack']);
    expect(failures(tooLarge())).toEqual([]);
  });
});
