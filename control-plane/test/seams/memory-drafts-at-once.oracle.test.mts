// What the pull request of a task's memories holds once every drafting is done, however they overlapped.
//
//   accept one; start; reject one; start; the last goes on, twice; the first goes on  // → no open pull request
//   accept one; start; accept two; start; the last goes on, twice; the first goes on  // → one and two
import { AsyncLocalStorage } from 'node:async_hooks';

import type { RunLinksPort } from '@memory/application/ports/run-links.port';
import { DraftMemoryPullRequests } from '@memory/application/services/draft-memory-pull-requests.service';
import { MemoryProposalSet } from '@memory/domain/aggregates/memory-proposal-set.aggregate';
import { MemorySet } from '@memory/domain/aggregates/memory-set.aggregate';
import { MemoryProposal } from '@memory/domain/entities/memory-proposal.entity';
import { MemoryProposalSetVersionConflictError } from '@memory/domain/exceptions/memory-proposal-set-version-conflict.error';
import type { MemoryProposalSetRepository } from '@memory/domain/repositories/memory-proposal-set.repository';
import type { MemorySetRepository } from '@memory/domain/repositories/memory-set.repository';
import { MemoryBody } from '@memory/domain/value-objects/memory-body';
import { MemoryProposalId } from '@memory/domain/value-objects/memory-proposal-id.vo';
import { MemoryProposalSetId } from '@memory/domain/value-objects/memory-proposal-set-id.vo';
import { MemoryProvenance } from '@memory/domain/value-objects/memory-provenance.vo';
import { MemoryRevisionId } from '@memory/domain/value-objects/memory-revision-id.vo';
import { MemoryScope } from '@memory/domain/value-objects/memory-scope.vo';
import { MemorySetId } from '@memory/domain/value-objects/memory-set-id.vo';
import { MemorySetSource } from '@memory/domain/value-objects/memory-set-source.vo';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { telemetryInMemory } from '@shared-kernel/application/ports/telemetry.fake-spec';
import { itemAt } from '@shared-kernel/domain/item-at';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, type Observe, saying, seen, sequences } from './histories';
import { HANDBOOK, memoryHost } from './memory-host';

const WORKSPACE = WorkspaceId.of('ws_1');
const TEAM = TeamId.of('team_1');
const TASK = TaskId.of('task_1');
const RUN = RunId.of('run_1');
const PERSON = UserId.of('user_1');
const BEGUN = new Date('2026-12-01T00:00:00Z');
const MINUTE = 60_000;

const NAMES = ['one', 'two'] as const;

type Name = (typeof NAMES)[number];

const STEPS = [
  'accept two',
  'reject one',
  'delete the task',
  // A drafting that is due starts, and reads what is accepted.
  'start',
  // The drafting that started first, or last, goes on: it writes its pull request, then saves what it did.
  'the first goes on',
  'the last goes on',
] as const;

type Step = (typeof STEPS)[number];
type History = readonly Step[];

// A person accepted one before the first step. Their decisions alone say what is left in an open pull request.
const intended = (history: History): readonly Name[] =>
  history.includes('delete the task')
    ? []
    : NAMES.filter((each) =>
        each === 'one'
          ? !history.includes('reject one')
          : history.includes('accept two'),
      );

// Histories in which each step has something to do: a person decides once, and nobody decides on a deleted task.
const possible = (history: History): boolean => {
  const decisions = history.filter(
    (step) =>
      step === 'accept two' ||
      step === 'reject one' ||
      step === 'delete the task',
  );
  let going: readonly number[] = [];

  return (
    new Set(decisions).size === decisions.length &&
    !decisions.slice(0, -1).includes('delete the task') &&
    history.every((step) => {
      if (step === 'start') {
        going = [...going, 2];

        return going.length <= 2;
      }

      if (step !== 'the first goes on' && step !== 'the last goes on') {
        return true;
      }

      const at = step === 'the first goes on' ? 0 : 1;
      const left = itemAt(going, at);

      going = going.flatMap((each, index) =>
        index !== at ? [each] : each === 1 ? [] : [each - 1],
      );

      return left !== undefined;
    })
  );
};

const memorySet = MemorySet.create({
  id: MemorySetId.of('set_1'),
  workspaceId: WORKSPACE,
  teamId: TEAM,
  keys: { line: null, station: null },
  source: MemorySetSource.of({ repository: HANDBOOK, path: 'memory' }),
  writable: true,
  files: [],
  lines: [],
  revisions: () => MemoryRevisionId.of('revision_1'),
  at: BEGUN,
  by: ChangeActor.spotlight(WORKSPACE),
});

const decision = (name: Name) => ({
  runId: RUN,
  id: MemoryProposalId.of(name),
  by: PERSON,
  at: BEGUN,
});

const proposalOf = (name: Name): MemoryProposal =>
  MemoryProposal.remembering({
    id: MemoryProposalId.of(name),
    body: MemoryBody.of(name),
    scope: MemoryScope.of({ teamId: TEAM }),
    provenance: MemoryProvenance.of({
      taskId: TASK,
      runId: RUN,
      steps: [1],
      notes: [],
    }),
    recordedAt: BEGUN,
  });

const written = (set: MemoryProposalSet): MemoryProposalSet =>
  MemoryProposalSet.rehydrate({
    id: set.id,
    taskId: set.taskId,
    workspaceId: set.workspaceId,
    proposals: set.proposals,
    pullRequests: set.pullRequests,
    job: set.job,
    version: set.version + 1,
    discarded: set.isDiscarded,
    failures: set.failures,
  });

const oneAccepted = (): MemoryProposalSet =>
  written(
    NAMES.reduce<MemoryProposalSet>(
      (set, name) => set.remember(proposalOf(name)),
      MemoryProposalSet.create({
        id: MemoryProposalSetId.of('proposals_1'),
        taskId: TASK,
        workspaceId: WORKSPACE,
      }),
    ).accept(decision('one')),
  );

const storedSet = () => {
  let stored: MemoryProposalSet | null = oneAccepted();

  return {
    get now(): MemoryProposalSet | null {
      return stored;
    },
    repository: partial<MemoryProposalSetRepository>({
      nextDueJob: async (now) => (stored?.isDue(now) ? stored : null),
      withId: async () => stored,
      forTaskLocked: async () => stored,
      writtenTo: async () => (stored ? [stored] : []),
      save: async (set) => {
        if (stored === null || stored.version !== set.version) {
          throw new MemoryProposalSetVersionConflictError(set.id.value);
        }

        stored = set.isDeleted ? null : written(set);
      },
    }),
  };
};

const QUIET = partial<LoggerPort>({
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  debug: () => undefined,
});

// Whatever can go on has gone on.
const still = (): Promise<void> =>
  new Promise((resolve) => {
    setImmediate(resolve);
  });

interface Left {
  // What the open pull requests of the task hold, each on its own.
  readonly open: readonly (readonly string[])[];
  // What Spotlight says is in an open pull request.
  readonly said: readonly string[];
}

const left = (names: readonly Name[]): Left => ({
  open: names.length === 0 ? [] : [names],
  said: names,
});

const driven = async (history: History, observe: Observe): Promise<void> => {
  let now = BEGUN.getTime();
  let started = 0;
  let waiting: { readonly drafting: number; readonly goOn: () => void }[] = [];
  const drafting = new AsyncLocalStorage<number>();
  const host = memoryHost(
    {},
    () =>
      new Promise((goOn) => {
        waiting = [...waiting, { drafting: drafting.getStore() ?? 0, goOn }];
      }),
  );
  const sets = storedSet();
  const service = new DraftMemoryPullRequests(
    sets.repository,
    partial<MemorySetRepository>({
      ofTeam: async () => [memorySet],
      sending: async () => [memorySet],
    }),
    host.port,
    partial<RunLinksPort>({ runPage: async () => null }),
    { now: () => new Date(now), sleep: async () => undefined },
    { inTransaction: <T,>(work: () => Promise<T>) => work() },
    QUIET,
    { report: () => undefined },
    {
      ...telemetryInMemory(),
      inSpan: (_name, _ids, work) => {
        started += 1;

        return drafting.run(started, work);
      },
    },
  );
  const goesOn = async (which: 'first' | 'last'): Promise<void> => {
    const inOrder = [...waiting].sort(
      (one, other) => one.drafting - other.drafting,
    );
    const chosen = which === 'first' ? inOrder[0] : inOrder.pop();

    waiting = waiting.filter((each) => each !== chosen);
    chosen?.goOn();
    await still();
  };
  const decides = async (
    change: (set: MemoryProposalSet) => MemoryProposalSet,
  ): Promise<void> => {
    if (sets.now) {
      await sets.repository.save(change(sets.now));
    }
  };
  const done = async (step: Step): Promise<void> => {
    switch (step) {
      case 'accept two':
        return decides((set) => set.accept(decision('two')));
      case 'reject one':
        return decides((set) => set.reject(decision('one')));
      case 'delete the task':
        return decides((set) => set.discard(BEGUN));
      case 'start':
        await service.processDue();
        return still();
      case 'the first goes on':
        return goesOn('first');
      case 'the last goes on':
        return goesOn('last');
    }
  };

  for (const step of history) {
    await done(step);
    now += 1_000;
  }

  // What is still going on ends, the last first, and whatever is due later has its time.
  for (let round = 0; round < 8; round += 1) {
    while (waiting.length > 0) {
      await goesOn('last');
    }

    now += 10 * MINUTE;
    await service.processDue();
    await still();
  }

  const result: Left = {
    open: host.pulls
      .filter((each) => each.state === 'open')
      .map((each) =>
        Object.keys(host.changesOf(each))
          .map((path) => path.replace('memory/', '').replace('.md', ''))
          .sort(),
      ),
    said:
      sets.now?.proposals
        .filter((each) => each.state === 'opened')
        .map((each) => each.id.value) ?? [],
  };

  observe('left', result);
};

oracleProperty({
  id: 'memory-drafts-at-once',
  law: {
    statement:
      'Once every drafting is done, the one open pull request of a task holds exactly the memories a person accepted and did not reject, and Spotlight says so; there is none when nothing is left or the task was deleted. It holds however the decisions and two draftings overlap.',
    authority:
      "The comment of MemoryProposalSet: 'the pull requests that write what a person accepted into the folders the team's memory sets send: one per repository, redrafted whenever a proposal is accepted or one to be written is dismissed'. draft-memory-pull-requests.service.spec.ts: 'closes a pull request a drafting opened while its task was deleted, then lets the set go'.",
    limits:
      'At most two draftings at once, in one repository no person pushes to, merges in or closes in. Each stops twice: before its commit, and once its pull request is written. A drafting whose server stops in the middle is not here.',
  },
  owns: [
    'src/contexts/memory/application/services/draft-memory-pull-requests.service.ts#DraftMemoryPullRequests.drafted',
  ],
  histories: sequences(STEPS, 7).filter(possible),
  label: (history) => ['accept one', ...history].join('; '),
  resolve: (history) => history,
  model: (history) => left(intended(history)),
  driver: noting(driven),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'left',
      'leaves the accepted memories in the open pull request',
      seen(observations, 'left'),
      expected,
    ) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 0 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'nothing is written',
      law: 'leaves the accepted memories in the open pull request',
      history: { enumerated: 0 },
      corrupt: saying('left', { open: [], said: ['one'] }),
    },
    {
      name: 'Spotlight does not say what is in the pull request',
      law: 'leaves the accepted memories in the open pull request',
      history: { enumerated: 0 },
      corrupt: saying('left', { open: [['one']], said: [] }),
    },
  ],
});
