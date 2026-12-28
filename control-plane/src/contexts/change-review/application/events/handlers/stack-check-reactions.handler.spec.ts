import { StackCheckReactions } from '@change-review/application/events/handlers/stack-check-reactions.handler';
import { ChangeStack } from '@change-review/domain/aggregates/change-stack.aggregate';
import { StackCheck } from '@change-review/domain/aggregates/stack-check.aggregate';
import { ChangeStackCompleted } from '@change-review/domain/events/change-stack-completed.event';
import type { ChangeStackRepository } from '@change-review/domain/repositories/change-stack.repository';
import type { StackCheckRepository } from '@change-review/domain/repositories/stack-check.repository';
import { ChangeStackId } from '@change-review/domain/value-objects/change-stack-id.vo';
import { CheckRequest } from '@change-review/domain/value-objects/check-request.vo';
import {
  Diff,
  type DiffFile,
} from '@change-review/domain/value-objects/diff.vo';
import { RepositoryStack } from '@change-review/domain/value-objects/repository-stack.vo';
import type { ProposedCohort } from '@change-review/domain/value-objects/stack-cohort.vo';
import { StackFacts } from '@change-review/domain/value-objects/stack-facts.vo';
import { HunkId } from '@change-review/domain/value-objects/stack-ids';
import { StackOrigin } from '@change-review/domain/value-objects/stack-origin.vo';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { RunnerId } from '@shared-kernel/domain/value-objects/runner-id.vo';
import { RunnerOffer } from '@shared-kernel/domain/value-objects/runner-offer.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-09-16T10:00:00Z');

const LATER = new Date(NOW.getTime() + 60_000);

const CHECKER = RunnerId.of('checker_1');

const STACK = ChangeStackId.of('stack-1');

const TASK = TaskId.of('task-1');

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

const DIFF = Diff.of(['schema.ts', 'api.ts'].map(changed));

const cohort = (hunks: string[][]): ProposedCohort => ({
  kind: 'change',
  title: 'Invitations',
  intent: 'Invitations',
  layers: hunks.map((each, at) => ({
    title: `Layer ${at + 1}`,
    summary: `Layer ${at + 1}`,
    dependsOn: [],
    hunks: each.map((hunk) => ({ hunk: HunkId.of(hunk) })),
    notes: each.map((hunk) => ({
      path: DIFF.fileOf(HunkId.of(hunk))?.path ?? hunk,
      note: 'Why',
    })),
    questions: [],
  })),
});

const begunWith = (request: CheckRequest | null) =>
  ChangeStack.startGeneration({
    id: STACK,
    origin: StackOrigin.run(RunId.of('run-1')),
    taskId: TASK,
    teamOfRun: TeamId.of('team_1'),
    trial: false,
    checkouts: 1,
    workspaceId: WorkspaceId.of('workspace-1'),
    owner: 'acme',
    repository: null,
    base: null,
    diff: DIFF,
    facts: StackFacts.of({ hunks: [], links: [], imports: [] }),
    request,
    now: NOW,
  });

const LAYERS = [cohort([['h1'], ['h2']])];

const stackWith = (request: CheckRequest | null) =>
  begunWith(request).propose(LAYERS, LATER);

const reacting = (
  stack: ChangeStack | null,
  check: StackCheck | null,
  taskStacks: readonly ChangeStack[] = stack ? [stack] : [],
) => {
  const added: StackCheck[] = [];
  const saved: StackCheck[] = [];
  const savedStacks: ChangeStack[] = [];

  const stacks = partial<ChangeStackRepository>({
    find: async () => stack,
    ofTask: async () => taskStacks,
    save: async (each: ChangeStack) => {
      savedStacks.push(each);
    },
  });

  const checks = partial<StackCheckRepository>({
    find: async () => check,
    add: async (each: StackCheck) => {
      added.push(each);
    },
    save: async (each: StackCheck) => {
      saved.push(each);
    },
  });

  return {
    reactions: new StackCheckReactions(checks, stacks, {
      now: () => LATER,
      sleep: async () => {},
    }),
    added,
    saved,
    savedStacks,
  };
};

const checkFor = (stack: ChangeStack) =>
  StackCheck.begin({
    stackId: stack.id,
    runId: stack.runId,
    taskId: stack.taskId,
    teamId: null,
    trial: false,
    workspaceId: stack.workspaceId,
    request: CheckRequest.of('npm test', null),
    stack: RepositoryStack.of({ repository: null, startedAt: LATER }),
    entries: stack.entries(),
    now: LATER,
  });

const failingFor = (stack: ChangeStack) =>
  checkFor(stack)
    .claimedFor(CHECKER, RunnerOffer.none(), LATER)
    .recordResult(
      CHECKER,
      {
        steps: stack.checkSteps(stack.entries()),
        layers: stack.layers(),
        leftOut: [],
      },
      [
        { step: 'whole', passed: true, output: '', durationMs: 1 },
        {
          step: stack.layers()[0],
          passed: false,
          output: 'no',
          durationMs: 1,
        },
      ],
      LATER,
    );

describe('StackCheckReactions', () => {
  it('begins a check once a stack that requested one completes', async () => {
    const stack = stackWith(CheckRequest.of('npm test', 'npm ci'));
    const { reactions, added } = reacting(stack, null);

    await reactions.onCompleted(
      new ChangeStackCompleted(STACK, stack.runId, stack.taskId, false),
    );

    expect(added).toHaveLength(1);
    expect(added[0]?.request.setup).toBe('npm ci');
    expect(added[0]?.taskId).toEqual(TASK);
    expect(added[0]?.statusAt(LATER)).toBe('waiting');
  });

  it('begins no check for a stack that requested none', async () => {
    const stack = stackWith(null);
    const { reactions, added } = reacting(stack, null);

    await reactions.onCompleted(
      new ChangeStackCompleted(STACK, stack.runId, stack.taskId, false),
    );

    expect(added).toEqual([]);
  });

  it('requests the stack to redraft once its layers fail', async () => {
    const stack = stackWith(CheckRequest.of('npm test', null));
    const { reactions, savedStacks } = reacting(stack, failingFor(stack));

    await reactions.onLayersFailed(STACK);

    expect(savedStacks[0]?.redrafting).toBe(true);
  });

  it('requests no second redraft when it hears of the failed layers again after the first ended', async () => {
    const stack = stackWith(CheckRequest.of('npm test', null));

    for (const ended of [
      failingFor(stack).retainCheckedLayers(LATER),
      failingFor(stack).redrafted(stack.entries(), LATER),
    ]) {
      const { reactions, savedStacks } = reacting(stack, ended);

      await reactions.onLayersFailed(STACK);

      expect(savedStacks).toEqual([]);
    }
  });

  it('redrafts no stack a newer one of its task superseded, and keeps its checked layers', async () => {
    const stack = stackWith(CheckRequest.of('npm test', null));
    const newer = ChangeStack.startGeneration({
      id: ChangeStackId.of('stack-2'),
      origin: StackOrigin.run(RunId.of('run-2')),
      taskId: TASK,
      teamOfRun: null,
      trial: false,
      checkouts: 1,
      workspaceId: WorkspaceId.of('workspace-1'),
      owner: 'acme',
      repository: null,
      base: null,
      diff: DIFF,
      facts: StackFacts.of({ hunks: [], links: [], imports: [] }),
      request: null,
      now: LATER,
    });
    const failing = failingFor(stack);
    const { reactions, saved, savedStacks } = reacting(stack, failing, [
      stack,
      newer,
    ]);

    await reactions.onLayersFailed(STACK);

    expect(savedStacks).toEqual([]);
    expect(saved[0]?.status).toBe('checked');
  });

  it('redrafts no stack a person asked to generate again, and keeps its checked layers', async () => {
    const again = begunWith(CheckRequest.of('npm test', null))
      .want()
      .stopUndrafted(NOW)
      .generateAgain()
      .propose(LAYERS, LATER);
    const { reactions, saved, savedStacks } = reacting(
      again,
      failingFor(again),
    );

    await reactions.onLayersFailed(STACK);

    expect(savedStacks).toEqual([]);
    expect(saved[0]?.status).toBe('checked');
  });

  it('hands the redrafted layers to the check', async () => {
    const stack = stackWith(CheckRequest.of('npm test', null));
    const redrafting = failingFor(stack);
    const { reactions, saved } = reacting(stack, redrafting);

    await reactions.onRedrafted(STACK);

    expect(saved[0]?.status).toBe('waiting');
    expect(saved[0]?.redraftCount).toBe(1);
  });

  it('retains the checked layers once redrafting ends', async () => {
    const stack = stackWith(CheckRequest.of('npm test', null));
    const redrafting = failingFor(stack);
    const { reactions, saved } = reacting(stack, redrafting);

    await reactions.onRedraftingEnded(STACK);

    expect(saved[0]?.statusAt(LATER)).toBe('checked');
  });
});
