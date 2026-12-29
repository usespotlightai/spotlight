// What becomes of the memories a run asked its team to remember, from the review to the pull request.
//
//   accept one; draft; reject one; draft    // → its pull request closed
//   accept one; draft; push; reject one     // → refused, as the pull request holds a person's commit
import { RejectMemoryHandler } from '@memory/application/commands/handlers/reject-memory.handler';
import { RejectMemoryCommand } from '@memory/application/commands/reject-memory.command';
import { MemoryReactions } from '@memory/application/events/handlers/memory-reactions.handler';
import type { ReviewsPort } from '@memory/application/ports/reviews.port';
import type { RunLinksPort } from '@memory/application/ports/run-links.port';
import type { StandingMemoriesPort } from '@memory/application/ports/standing-memories.port';
import { CheckMemoryPullRequests } from '@memory/application/services/check-memory-pull-requests.service';
import { DraftMemoryPullRequests } from '@memory/application/services/draft-memory-pull-requests.service';
import type {
  MemoryAccess,
  Reviewing,
} from '@memory/application/services/memory-access.service';
import type { MemoryRetirementRepository } from '@memory/domain/repositories/memory-retirement.repository';
import { telemetryInMemory } from '@shared-kernel/application/ports/telemetry.fake-spec';
import { itemAt } from '@shared-kernel/domain/item-at';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, type Observe, saying, seen } from './histories';
import { memoryHost } from './memory-host';
import {
  BEGUN,
  decisionOn,
  idOf,
  memorySetsOf,
  type Name,
  NAMES,
  PERSON,
  QUIET,
  RUNS,
  storedProposals,
  TASK,
  TEAM,
} from './memory-proposals-in-memory';

const HOUR_MS = 60 * 60_000;
// How often Spotlight looks for what is due in one step, an hour apart.
const ROUNDS = 8;

const STEPS = [
  'accept one',
  'accept two',
  'reject one',
  // By the address of another run, which did not propose it.
  'reject one of another run',
  // Spotlight writes what is due, until nothing is.
  'draft',
  // A person at the code host, on the newest pull request.
  'merge',
  'merge, unheard',
  'close',
  'close, unheard',
  'push',
  // The team's configuration lets Spotlight write to its folder, or no longer.
  'turn writing off or on',
  'hourly check',
  'delete the task',
] as const;

type Step = (typeof STEPS)[number];
type History = readonly Step[];

type Stage =
  | 'proposed'
  // Accepted, and not in a pull request yet.
  | 'accepted'
  // Accepted, and no folder takes it.
  | 'no folder'
  | 'opened'
  | 'merged'
  | 'closed';

interface Settled {
  readonly at: number;
  readonly rejected: boolean;
}

interface Pull {
  readonly holds: readonly Name[];
  readonly state: 'open' | 'merged' | 'closed';
  // Spotlight found that a person pushed to it, and says so. Null once it no longer knows of it.
  readonly held: boolean | null;
}

interface Told {
  // Null once the task was deleted and nothing is left to do.
  readonly memories: Readonly<Record<Name, Stage>> | null;
  // The hour each one merged or closed, and whether a person rejected it here.
  readonly settled: Readonly<Partial<Record<Name, Settled>>>;
  readonly pulls: readonly Pull[];
  readonly refused: number;
}

interface State {
  readonly hour: number;
  readonly settled: Told['settled'];
  readonly memories: Readonly<Record<Name, Stage>>;
  readonly pulls: readonly (Pull & { readonly pushed: boolean })[];
  readonly refused: number;
  readonly writes: boolean;
  readonly deleted: 'no' | 'yes' | 'and gone';
  // The newest pull request settled and Spotlight does not know.
  readonly unheard: boolean;
  readonly due: boolean;
}

const FIRST: State = {
  hour: 0,
  settled: {},
  memories: { one: 'proposed', two: 'proposed' },
  pulls: [],
  refused: 0,
  writes: true,
  deleted: 'no',
  unheard: false,
  due: false,
};

const moved = (
  memories: State['memories'],
  from: readonly Stage[],
  to: Stage,
): State['memories'] => ({
  one: from.includes(memories.one) ? to : memories.one,
  two: from.includes(memories.two) ? to : memories.two,
});

const are = (state: State, stages: readonly Stage[]): readonly Name[] =>
  NAMES.filter((each) => stages.includes(state.memories[each]));

const newestOf = (state: State): State['pulls'][number] | undefined =>
  itemAt(state.pulls, state.pulls.length - 1);

const withNewest = (
  state: State,
  change: Partial<State['pulls'][number]>,
): State => {
  const newest = newestOf(state);

  return newest
    ? {
        ...state,
        pulls: [...state.pulls.slice(0, -1), { ...newest, ...change }],
      }
    : state;
};

const settledAt = (
  state: State,
  names: readonly Name[],
  settled: Settled,
): State['settled'] => ({
  ...state.settled,
  ...Object.fromEntries(names.map((each) => [each, settled])),
});

// Spotlight learns that the newest pull request merged or closed at that hour. What still waits goes into another.
const heard = (state: State, at = state.hour): State => {
  const memories = moved(
    state.memories,
    ['opened'],
    newestOf(state)?.state === 'merged' ? 'merged' : 'closed',
  );
  const next = {
    ...state,
    memories,
    settled: settledAt(state, are(state, ['opened']), { at, rejected: false }),
    unheard: false,
  };

  return { ...next, due: state.due || are(next, ['accepted']).length > 0 };
};

const drafted = (before: State): State => {
  if (!before.due) {
    return before;
  }

  const state = { ...(before.unheard ? heard(before) : before), due: false };
  const newest = newestOf(state);
  const open = newest?.state === 'open' ? newest : null;

  if (state.deleted !== 'no') {
    return {
      ...(open ? withNewest(state, { state: 'closed' }) : state),
      deleted: 'and gone',
    };
  }

  const wanted = are(state, ['accepted', 'no folder', 'opened']);

  if (open?.pushed) {
    // The pull request is the person's now.
    return {
      ...withNewest(state, { held: true }),
      memories: state.writes
        ? moved(state.memories, ['no folder'], 'accepted')
        : moved(state.memories, ['accepted'], 'no folder'),
    };
  }
  if (!state.writes || wanted.length === 0) {
    return {
      ...(open ? withNewest(state, { state: 'closed' }) : state),
      memories: moved(state.memories, ['accepted', 'opened'], 'no folder'),
    };
  }

  return {
    ...(open
      ? withNewest(state, { holds: wanted })
      : {
          ...state,
          pulls: [
            ...state.pulls,
            { holds: wanted, state: 'open', held: false, pushed: false },
          ],
        }),
    memories: moved(state.memories, ['accepted', 'no folder'], 'opened'),
  };
};

const settled = (
  state: State,
  how: 'merged' | 'closed',
  hears: boolean,
): State => {
  if (newestOf(state)?.state !== 'open') {
    return state;
  }

  const next = withNewest(state, { state: how });

  // The host says when it settled: half an hour before Spotlight hears of it.
  return hears ? heard(next, state.hour - 0.5) : { ...next, unheard: true };
};

const after = (before: State, step: Step): State => {
  const state = { ...before, hour: before.hour + 1 };
  const refused = { ...state, refused: state.refused + 1 };

  switch (step) {
    case 'accept one':
    case 'accept two': {
      const name = step === 'accept one' ? 'one' : 'two';

      return state.deleted === 'and gone' || state.memories[name] !== 'proposed'
        ? refused
        : {
            ...state,
            memories: { ...state.memories, [name]: 'accepted' },
            due: true,
          };
    }
    case 'reject one': {
      const { one } = state.memories;

      // The team merged or closed it already: Spotlight finds that out first.
      if (one === 'opened' && state.unheard) {
        return { ...heard(state), refused: refused.refused };
      }

      if (state.deleted !== 'no' || one === 'merged' || one === 'closed') {
        return refused;
      }
      if (one === 'opened' && newestOf(state)?.pushed === true) {
        return withNewest(refused, { held: true });
      }

      return {
        ...state,
        memories: { ...state.memories, one: 'closed' },
        settled: settledAt(state, ['one'], { at: state.hour, rejected: true }),
        due: state.due || one !== 'proposed',
      };
    }
    case 'reject one of another run':
      return refused;
    case 'draft':
      return { ...drafted(state), hour: state.hour + ROUNDS };
    case 'merge':
      return settled(state, 'merged', true);
    case 'merge, unheard':
      return settled(state, 'merged', false);
    case 'close':
      return settled(state, 'closed', true);
    case 'close, unheard':
      return settled(state, 'closed', false);
    case 'push':
      return newestOf(state)?.state === 'open'
        ? withNewest(state, { pushed: true })
        : state;
    case 'turn writing off or on': {
      const waits = are(state, ['no folder']).length > 0;

      return {
        ...state,
        writes: !state.writes,
        memories: moved(state.memories, ['no folder'], 'accepted'),
        due: state.due || waits,
      };
    }
    case 'hourly check': {
      // What a pull request with a person's commits kept waiting is tried again.
      const next = {
        ...state,
        due: state.due || are(state, ['accepted']).length > 0,
      };

      return next.unheard ? heard(next) : next;
    }
    case 'delete the task':
      return state.deleted === 'no'
        ? {
            ...state,
            memories: moved(
              state.memories,
              ['proposed', 'accepted', 'no folder', 'opened'],
              'closed',
            ),
            settled: settledAt(
              state,
              are(state, ['proposed', 'accepted', 'no folder', 'opened']),
              { at: state.hour, rejected: false },
            ),
            deleted: 'yes',
            due: true,
          }
        : state;
  }
};

// Every history of up to that many steps, each of which but the last changes something.
const lives = (state: State, most: number): readonly History[] =>
  STEPS.flatMap((step) => {
    const to = after(state, step);
    const changes =
      JSON.stringify({ ...to, refused: 0, hour: 0 }) !==
      JSON.stringify({ ...state, refused: 0, hour: 0 });

    return [
      [step],
      ...(most > 1 && changes
        ? lives(to, most - 1).map((rest) => [step, ...rest])
        : []),
    ];
  });

const from = (begun: History, most: number): readonly History[] =>
  lives(begun.reduce(after, FIRST), most).map((rest) => [...begun, ...rest]);

const driven = async (history: History, observe: Observe): Promise<void> => {
  let hour = 0;
  let writes = true;
  let refused = 0;
  const clock = {
    now: () => new Date(BEGUN.getTime() + hour * HOUR_MS),
    sleep: async () => undefined,
  };
  const transaction = { inTransaction: <T,>(work: () => Promise<T>) => work() };
  const host = memoryHost({});
  const proposals = storedProposals();
  const memorySets = memorySetsOf(() => writes);
  const retirements = partial<MemoryRetirementRepository>({
    openedIn: async () => [],
    opened: async () => [],
  });
  const reactions = new MemoryReactions(
    partial<ReviewsPort>({}),
    proposals.repository,
    memorySets,
    retirements,
    transaction,
    clock,
  );
  const checking = new CheckMemoryPullRequests(
    proposals.repository,
    retirements,
    memorySets,
    partial<StandingMemoriesPort>({}),
    host.port,
    reactions,
    transaction,
    clock,
    QUIET,
  );
  const rejecting = new RejectMemoryHandler(
    partial<MemoryAccess>({
      toDecide: async (teamId, taskId, viewerId) => {
        if (
          !teamId.equals(TEAM) ||
          !taskId.equals(TASK) ||
          !viewerId.equals(PERSON)
        ) {
          return null;
        }

        return partial<Reviewing>({
          task: partial<Reviewing['task']>({ id: TASK }),
          access: partial<Reviewing['access']>({ by: PERSON }),
        });
      },
    }),
    proposals.repository,
    host.port,
    transaction,
    clock,
  );
  const drafting = new DraftMemoryPullRequests(
    proposals.repository,
    memorySets,
    host.port,
    partial<RunLinksPort>({ runPage: async () => null }),
    clock,
    transaction,
    QUIET,
    { report: () => undefined },
    telemetryInMemory(),
  );
  const newest = () => itemAt(host.pulls, host.pulls.length - 1);
  const decides = async (decision: () => Promise<void>): Promise<void> => {
    try {
      await decision();
    } catch {
      refused += 1;
    }
  };
  const accepts = (name: Name): Promise<void> =>
    decides(async () => {
      if (!proposals.now) {
        throw new Error('the set is gone');
      }

      await proposals.changed((set) =>
        set.accept(decisionOn(name, clock.now())),
      );
    });
  const rejects = (run: Name): Promise<void> =>
    decides(() =>
      rejecting.execute(
        new RejectMemoryCommand(
          TEAM.value,
          TASK.value,
          RUNS[run].value,
          idOf('one').value,
          PERSON.value,
        ),
      ),
    );
  const settles = async (
    how: 'merged' | 'closed',
    hears: boolean,
  ): Promise<void> => {
    const pull = newest();

    if (pull?.state !== 'open') {
      return;
    }
    if (how === 'merged') {
      host.merged(pull);
    } else {
      pull.state = 'closed';
    }
    if (hears) {
      await reactions.onPullRequestClosed({
        pullRequest: pull.url,
        merged: how === 'merged',
        closedAt: new Date(clock.now().getTime() - HOUR_MS / 2).toISOString(),
      });
    }
  };
  const done = async (step: Step): Promise<void> => {
    switch (step) {
      case 'accept one':
        return accepts('one');
      case 'accept two':
        return accepts('two');
      case 'reject one':
        return rejects('one');
      case 'reject one of another run':
        return rejects('two');
      case 'draft':
        for (let round = 0; round < ROUNDS; round += 1) {
          await drafting.processDue();
          await drafting.idle();
          hour += 1;
        }
        return;
      case 'merge':
        return settles('merged', true);
      case 'merge, unheard':
        return settles('merged', false);
      case 'close':
        return settles('closed', true);
      case 'close, unheard':
        return settles('closed', false);
      case 'push': {
        const pull = newest();

        if (pull?.state === 'open') {
          host.pushedTo(pull);
        }
        return;
      }
      case 'turn writing off or on':
        writes = !writes;
        return reactions.onFoldersChanged(TEAM);
      case 'hourly check':
        return checking.check();
      case 'delete the task':
        return proposals.changed((set) =>
          set.isDiscarded ? set : set.discard(clock.now()),
        );
    }
  };

  for (const step of history) {
    hour += 1;
    await done(step);
  }

  const stageOf = (name: Name): Stage | 'none' => {
    const found = proposals.now?.proposals.find((each) =>
      each.id.equals(idOf(name)),
    );

    return found ? (found.waitsForFolder ? 'no folder' : found.state) : 'none';
  };

  const settled = Object.fromEntries(
    NAMES.flatMap((name) => {
      const stage = proposals.now?.proposals.find((each) =>
        each.id.equals(idOf(name)),
      )?.stage;

      return stage?.kind === 'merged' || stage?.kind === 'closed'
        ? [
            [
              name,
              {
                at: (stage.at.getTime() - BEGUN.getTime()) / HOUR_MS,
                rejected:
                  stage.kind === 'closed' && stage.by?.equals(PERSON) === true,
              },
            ],
          ]
        : [];
    }),
  );

  observe('told', {
    settled,
    memories: proposals.now
      ? { one: stageOf('one'), two: stageOf('two') }
      : null,
    pulls: host.pulls.map((pull) => ({
      holds: Object.keys(host.changesOf(pull))
        .map((path) => path.replace('memory/', '').replace('.md', ''))
        .sort(),
      state: pull.state,
      held:
        proposals.now?.pullRequests.all.find(
          (each) => each.url.value === pull.url,
        )?.held ?? null,
    })),
    refused,
  });
};

oracleProperty({
  id: 'memory-proposal-lives',
  law: {
    statement:
      'A memory a run proposed goes into a pull request once a person accepted it, and into no pull request before. One a person rejects leaves its pull request, which closes when it held nothing else, and the reject is refused once a person merged or closed that pull request, or pushed to it. What the team merged is merged and what it closed is closed, heard of at once or found later, and what still waits then goes into another pull request. Once Spotlight may not write to the folder, the next drafting closes a pull request nobody pushed to, and the accepted memories wait until it may. A deleted task leaves no open pull request.',
    authority:
      "MemoryProposal in memory-proposal.entity.ts: 'It waits for a person to accept or dismiss it. Once accepted, it waits to be written into a pull request of the folder its memory set sends, and settles when that pull request merges or closes.' MemoryPullRequest in memory-pull-request.vo.ts: 'It is held once a person pushed to its branch: Spotlight then leaves it as it is, so a proposal in it is changed only by hand.' CheckMemoryPullRequests: 'settles one that merged or closed when its webhook never came'. draft-memory-pull-requests.service.spec.ts: 'closes the open pull requests of a deleted task, then lets the set go'.",
    limits:
      'Two memories to remember, each of a run of its own, in one folder: one whose folder moves to another repository leaves its pull request in plain tests. Forgetting, names of files and applies are in memory-drafts, two draftings at once in memory-drafts-at-once. A code host that does not answer, and a pull request reopened after it was closed, are not here.',
  },
  owns: [
    'src/contexts/memory/domain/aggregates/memory-proposal-set.aggregate.ts#MemoryProposalSet.accept',
    'src/contexts/memory/domain/aggregates/memory-proposal-set.aggregate.ts#MemoryProposalSet.reject',
    'src/contexts/memory/domain/aggregates/memory-proposal-set.aggregate.ts#MemoryProposalSet.drafted',
    'src/contexts/memory/domain/aggregates/memory-proposal-set.aggregate.ts#MemoryProposalSet.pullRequestSettled',
    'src/contexts/memory/domain/aggregates/memory-proposal-set.aggregate.ts#MemoryProposalSet.foldersChangedIn',
    'src/contexts/memory/domain/aggregates/memory-proposal-set.aggregate.ts#MemoryProposalSet.discard',
    'src/contexts/memory/application/services/check-memory-pull-requests.service.ts#CheckMemoryPullRequests.check',
  ],
  // Nothing happens before a person accepts one.
  histories: [
    ...from(['accept one'], 5),
    // One waits beside a pull request a person pushed to.
    ...from(['accept one', 'draft', 'push', 'accept two', 'draft'], 3),
  ],
  label: (history) => history.join('; '),
  resolve: (history: History) => history,
  model: (history): Told => {
    const { memories, settled, pulls, refused, deleted } = history.reduce(
      after,
      FIRST,
    );

    return {
      memories: deleted === 'and gone' ? null : memories,
      settled: deleted === 'and gone' ? {} : settled,
      pulls: pulls.map(({ holds, state, held }) => ({
        holds,
        state,
        held: deleted === 'and gone' ? null : held,
      })),
      refused,
    };
  },
  driver: noting(driven),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'told',
      'writes, takes out and settles what the team decided',
      seen(observations, 'told'),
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
      name: 'nothing is known',
      law: 'writes, takes out and settles what the team decided',
      history: { enumerated: 0 },
      corrupt: saying('told', {
        memories: null,
        settled: {},
        pulls: [],
        refused: 9,
      }),
    },
  ],
});
