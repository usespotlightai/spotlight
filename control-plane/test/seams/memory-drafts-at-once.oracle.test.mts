// What the pull request of a task's memories holds once every drafting is done, however they overlapped.
//
//   accept one; start; reject one; start; the last goes on, twice; the first goes on  // → no open pull request
//   accept one; start; accept two; start; the last goes on, twice; the first goes on  // → one and two
import { AsyncLocalStorage } from 'node:async_hooks';

import type { RunLinksPort } from '@memory/application/ports/run-links.port';
import { DraftMemoryPullRequests } from '@memory/application/services/draft-memory-pull-requests.service';
import { telemetryInMemory } from '@shared-kernel/application/ports/telemetry.fake-spec';
import { itemAt } from '@shared-kernel/domain/item-at';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, type Observe, saying, seen, sequences } from './histories';
import { memoryHost } from './memory-host';
import {
  BEGUN,
  decisionOn,
  idOf,
  memorySetsOf,
  type Name,
  NAMES,
  QUIET,
  storedProposals,
} from './memory-proposals-in-memory';

const MINUTE = 60_000;

const ROUNDS = { 'at once': 8, slowly: 24 } as const;

const STEPS = [
  'accept two',
  'reject one',
  'delete the task',
  // A person merges the open pull request as it is, which Spotlight hears of only at the end.
  'merge',
  // A drafting that is due starts, and reads what is accepted.
  'start',
  // The drafting that started first, or last, goes on: it writes its pull request, then saves what it did.
  'the first goes on',
  'the last goes on',
] as const;

type Step = (typeof STEPS)[number];
type Steps = readonly Step[];

interface History {
  readonly steps: Steps;
  // How what still goes on ends: one after the other at once, or so slowly that the next that is due starts before.
  readonly ends: 'at once' | 'slowly';
}

// A person accepted one before the first step. Their decisions alone say what is left in an open pull request.
const intended = (history: Steps): readonly Name[] =>
  history.includes('delete the task')
    ? []
    : NAMES.filter((each) =>
        each === 'one'
          ? !history.includes('reject one')
          : history.includes('accept two'),
      );

// Histories in which each step has something to do: a person decides once, and nobody decides on a deleted task.
const possible = (history: Steps): boolean => {
  const decisions = history.filter(
    (step) =>
      step === 'accept two' ||
      step === 'reject one' ||
      step === 'delete the task' ||
      step === 'merge',
  );
  let going: readonly number[] = [];
  let starts = 0;

  return (
    new Set(decisions).size === decisions.length &&
    !decisions.slice(0, -1).includes('delete the task') &&
    // Rejecting what was merged: memory-proposal-lives.
    !(
      decisions.includes('merge') &&
      decisions.indexOf('merge') < decisions.indexOf('reject one')
    ) &&
    history.every((step) => {
      if (step === 'start') {
        going = [...going, 2];
        starts += 1;

        return going.length <= 2;
      }

      if (step === 'merge') {
        // Once the first drafting wrote it, and before another began.
        return starts === 1 && !going.includes(2);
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
  // What Spotlight says was merged.
  readonly saidMerged: readonly string[];
}

// What the team merged is asked for no more, whether or not a person rejected it since.
const left = (names: readonly Name[], merged: readonly string[] = []): Left => {
  const waits = names.filter((each) => !merged.includes(each));
  const idsOf = (some: readonly Name[]) => some.map((each) => idOf(each).value);

  return {
    open: waits.length === 0 ? [] : [waits],
    said: idsOf(waits),
    saidMerged: idsOf(names.filter((each) => merged.includes(each))),
  };
};

const namesIn = (paths: readonly string[]): readonly string[] =>
  paths.map((path) => path.replace('memory/', '').replace('.md', '')).sort();

const driven = async (
  { steps, ends }: History,
  observe: Observe,
): Promise<void> => {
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
  const sets = storedProposals();
  const service = new DraftMemoryPullRequests(
    sets.repository,
    memorySetsOf(() => true),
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
  const done = async (step: Step): Promise<void> => {
    switch (step) {
      case 'accept two':
        return sets.changed((set) => set.accept(decisionOn('two')));
      case 'reject one':
        return sets.changed((set) => set.reject(decisionOn('one')));
      case 'delete the task':
        return sets.changed((set) => set.discard(BEGUN));
      case 'merge': {
        const pull = host.pulls.find((each) => each.state === 'open');

        if (pull) {
          host.merged(pull);
        }
        return;
      }
      case 'start':
        await service.processDue();
        return still();
      case 'the first goes on':
        return goesOn('first');
      case 'the last goes on':
        return goesOn('last');
    }
  };

  await sets.changed((set) => set.accept(decisionOn('one')));

  for (const step of steps) {
    await done(step);
    now += 1_000;
  }

  // What is still going on ends, and whatever is due within minutes has its time. At once, the last ends first. Slowly,
  // each takes over a minute from one stop to the next, and the first goes on first.
  const settles = async (): Promise<void> => {
    for (
      let round = 0;
      round < ROUNDS[ends] &&
      (waiting.length > 0 || sets.now?.hasPendingJob === true);
      round += 1
    ) {
      if (ends === 'slowly') {
        await goesOn('first');
      }
      while (ends === 'at once' && waiting.length > 0) {
        await goesOn('last');
      }

      now += MINUTE;
      await service.processDue();
      await still();
    }

    if (waiting.length > 0 || sets.now?.hasPendingJob === true) {
      throw new Error('it never ends');
    }
  };

  await settles();

  // Then Spotlight hears of the merge.
  for (const { url } of host.pulls.filter((each) => each.state === 'merged')) {
    await sets.changed((set) =>
      set.pullRequestSettled({
        url: PullRequestUrl.of(url),
        merged: true,
        at: new Date(now),
      }),
    );
  }

  await settles();

  const saidToBe = (state: 'opened' | 'merged'): readonly string[] =>
    sets.now?.proposals
      .filter((each) => each.state === state)
      .map((each) => each.id.value) ?? [];
  const result: Left = {
    open: host.pulls
      .filter((each) => each.state === 'open')
      .map((each) => namesIn(Object.keys(host.changesOf(each)))),
    said: saidToBe('opened'),
    saidMerged: saidToBe('merged'),
  };

  observe('merged', namesIn(Object.keys(host.main)));

  observe('left', result);
};

// What the driver saw on the main branch: which files a merge brings in depends on what was written last.
const mergedIn = (
  observations: Parameters<typeof seen>[0],
): readonly string[] => {
  const merged = seen(observations, 'merged');

  return Array.isArray(merged) ? merged.map(String) : [];
};

oracleProperty({
  id: 'memory-drafts-at-once',
  law: {
    statement:
      'Once every drafting is done, within minutes the one open pull request of a task holds exactly the memories a person accepted and did not reject, and Spotlight says so; there is none when nothing is left or the task was deleted. What the team merged meanwhile is said to be merged, and asked for no more. It holds however the decisions and two draftings overlap, and however slowly each drafting goes on: they do not start each other again without end.',
    authority:
      "The comment of MemoryProposalSet: 'the pull requests that write what a person accepted into the folders the team's memory sets send: one per repository, redrafted whenever a proposal is accepted or one to be written is dismissed'. draft-memory-pull-requests.service.spec.ts: 'closes a pull request a drafting opened while its task was deleted, then lets the set go'.",
    limits:
      'At most two draftings at once, in one repository no person pushes to or closes in. Nobody merges in the half minute in which two draftings overlapped and the next has not followed: what one of them wrote last may then be merged, and Spotlight may say otherwise. What a merge brought in is read from the host, not foretold. Each stops twice: before its commit, and once its pull request is written. A drafting whose server stops in the middle is not here.',
  },
  owns: [
    'src/contexts/memory/application/services/draft-memory-pull-requests.service.ts#DraftMemoryPullRequests.drafted',
  ],
  histories: sequences(STEPS, 7)
    .filter(possible)
    .flatMap((steps) => [
      { steps, ends: 'at once' } as const,
      { steps, ends: 'slowly' } as const,
    ]),
  label: ({ steps, ends }) =>
    `${['accept one', ...steps].join('; ')}; the rest ${ends}`,
  resolve: (history: History) => history,
  model: ({ steps }) => intended(steps),
  driver: noting(driven),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'left',
      'leaves the accepted memories in the open pull request',
      seen(observations, 'left'),
      left(expected, mergedIn(observations)),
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
      corrupt: saying('left', { open: [], said: ['one'], saidMerged: [] }),
    },
    {
      name: 'Spotlight does not say what is in the pull request',
      law: 'leaves the accepted memories in the open pull request',
      history: { enumerated: 0 },
      corrupt: saying('left', { open: [['one']], said: [], saidMerged: [] }),
    },
  ],
});
