// What becomes of a memory a person agreed to forget, while the team goes on changing its file.
//
//   draft; merge; apply       // → a pull request that deletes the file, and the memory forgotten
//   rewrite; draft            // → no pull request: nobody agreed to forget the new text, applied or not
//   move; draft; apply; draft // → waits for the apply, then deletes the file where it is now
import { createHash } from 'node:crypto';

import { MemoryReactions } from '@memory/application/events/handlers/memory-reactions.handler';
import type { ReviewsPort } from '@memory/application/ports/reviews.port';
import type { RunLinksPort } from '@memory/application/ports/run-links.port';
import type { StandingMemoriesPort } from '@memory/application/ports/standing-memories.port';
import { CheckMemoryPullRequests } from '@memory/application/services/check-memory-pull-requests.service';
import { DraftMemoryPullRequests } from '@memory/application/services/draft-memory-pull-requests.service';
import { MemoryProposalSet } from '@memory/domain/aggregates/memory-proposal-set.aggregate';
import { MemorySet } from '@memory/domain/aggregates/memory-set.aggregate';
import { MemoryProposal } from '@memory/domain/entities/memory-proposal.entity';
import { MemorySetUpdated } from '@memory/domain/events/memory-set-updated.event';
import type { MemoryRetirementRepository } from '@memory/domain/repositories/memory-retirement.repository';
import type { MemorySetRepository } from '@memory/domain/repositories/memory-set.repository';
import { MemoryBody } from '@memory/domain/value-objects/memory-body';
import { MemoryFile } from '@memory/domain/value-objects/memory-file.vo';
import { MemoryKey } from '@memory/domain/value-objects/memory-key.vo';
import { MemoryName } from '@memory/domain/value-objects/memory-name.vo';
import { MemoryProposalId } from '@memory/domain/value-objects/memory-proposal-id.vo';
import { MemoryProposalSetId } from '@memory/domain/value-objects/memory-proposal-set-id.vo';
import { MemoryProvenance } from '@memory/domain/value-objects/memory-provenance.vo';
import { MemoryRevisionId } from '@memory/domain/value-objects/memory-revision-id.vo';
import { MemoryScope } from '@memory/domain/value-objects/memory-scope.vo';
import { MemorySetId } from '@memory/domain/value-objects/memory-set-id.vo';
import { MemorySetSource } from '@memory/domain/value-objects/memory-set-source.vo';
import { telemetryInMemory } from '@shared-kernel/application/ports/telemetry.fake-spec';
import { firstOf, itemAt } from '@shared-kernel/domain/item-at';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, type Observe, saying, seen } from './histories';
import { HANDBOOK, HOST_WORKSPACE, memoryHost } from './memory-host';
import {
  BEGUN,
  PERSON,
  QUIET,
  RUNS,
  storedProposals,
  TASK,
  TEAM,
} from './memory-proposals-in-memory';

const HOUR_MS = 60 * 60_000;
// How often Spotlight looks for what is due in one step, an hour apart.
const ROUNDS = 6;
// The folder the team's memories go in, and the one it moves them to.
const FOLDERS = ['memory', 'notes'] as const;
// What the person saw when they agreed to forget it.
const AGREED = 'text 1';

const STEPS = [
  // Something of the task is to be written, so Spotlight drafts its pull request until nothing is due.
  'draft',
  // The hourly check looks after what a drafting left to do.
  'check',
  // The team merges a change of the file, which an apply brings in later. Rewriting it again takes that back.
  'rewrite',
  'remove',
  'move',
  'apply',
  // A person at the code host, on the newest pull request.
  'merge',
  'close',
  'push',
  // Every apply so far reaches Spotlight once more.
  'hear it all again',
] as const;

type Step = (typeof STEPS)[number];
type History = readonly Step[];
type Folder = (typeof FOLDERS)[number];

type Wish =
  | 'accepted'
  | 'in a pull request'
  | 'forgotten'
  | 'removed by the team'
  // The team closed its pull request.
  | 'dismissed'
  // The team changed the memory first, so Spotlight let it go.
  | 'left as it is';

interface Told {
  readonly wish: Wish;
  readonly pulls: readonly {
    readonly deletes: string;
    readonly text: string;
    readonly state: 'open' | 'merged' | 'closed';
  }[];
}

interface State extends Told {
  // The file on the main branch, and as the last apply left it.
  readonly main: string | null;
  readonly stands: string | null;
  // The folder of each.
  readonly folder: Folder;
  readonly sent: Folder;
  // A person pushed to the newest pull request.
  readonly pushed: boolean;
}

const FIRST: State = {
  wish: 'accepted',
  pulls: [],
  main: AGREED,
  stands: AGREED,
  folder: 'memory',
  sent: 'memory',
  pushed: false,
};

const pathIn = (folder: string): string => `${folder}/queues.md`;

const rewritten = (text: string | null): string =>
  text === AGREED ? 'text 2' : AGREED;

const newestIs = (
  state: State,
  how: 'open' | 'merged' | 'closed',
): State['pulls'] =>
  state.pulls.map((each, at) =>
    at === state.pulls.length - 1 ? { ...each, state: how } : each,
  );

const isOpen = (state: State): boolean =>
  itemAt(state.pulls, state.pulls.length - 1)?.state === 'open';

const deletedBy = (state: State): string | undefined =>
  itemAt(state.pulls, state.pulls.length - 1)?.deletes;

const drafted = (state: State): State => {
  if (isOpen(state) && state.pushed) {
    return state;
  }

  const wanted =
    state.wish === 'accepted' || state.wish === 'in a pull request';
  // No file where the last apply left it: only the next apply tells whether the team removed or moved it.
  const isGone = state.main === null || state.folder !== state.sent;

  if (wanted && state.stands === AGREED && state.main === AGREED && !isGone) {
    return {
      ...state,
      wish: 'in a pull request',
      pulls: [
        ...(isOpen(state) ? state.pulls.slice(0, -1) : state.pulls),
        { deletes: pathIn(state.sent), text: AGREED, state: 'open' },
      ],
    };
  }

  return {
    ...state,
    wish: !wanted
      ? state.wish
      : state.stands === null
        ? 'removed by the team'
        : state.stands === AGREED && isGone
          ? 'accepted'
          : 'left as it is',
    pulls: isOpen(state) ? newestIs(state, 'closed') : state.pulls,
  };
};

const settled = (state: State, how: 'merged' | 'closed'): State => {
  // The host does not merge the deletion of a file that changed or moved since.
  if (
    !isOpen(state) ||
    (how === 'merged' &&
      state.main !== null &&
      (state.main !== AGREED || deletedBy(state) !== pathIn(state.folder)))
  ) {
    return state;
  }

  return {
    ...state,
    main: how === 'merged' ? null : state.main,
    pulls: newestIs(state, how),
    wish:
      state.wish === 'in a pull request'
        ? how === 'merged'
          ? 'forgotten'
          : 'dismissed'
        : state.wish,
  };
};

const after = (state: State, step: Step): State => {
  switch (step) {
    case 'draft':
      return drafted(state);
    case 'check':
      return state.wish === 'accepted' ? drafted(state) : state;
    case 'rewrite':
      return { ...state, main: rewritten(state.main) };
    case 'remove':
      return { ...state, main: null };
    case 'move':
      return state.main === null
        ? state
        : {
            ...state,
            folder: state.folder === 'memory' ? 'notes' : 'memory',
          };
    case 'apply':
      return {
        ...state,
        stands: state.main,
        sent: state.folder,
        wish:
          state.main === null &&
          state.wish === 'in a pull request' &&
          // Elsewhere it is for the next drafting to find out.
          deletedBy(state) === pathIn(state.folder)
            ? 'forgotten'
            : state.wish,
      };
    case 'merge':
      return settled(state, 'merged');
    case 'close':
      return settled(state, 'closed');
    case 'push':
      return isOpen(state) ? { ...state, pushed: true } : state;
    case 'hear it all again':
      return state;
  }
};

// Every history of up to that many steps, each of which but the last changes something. The hourly check comes only
// while the wish waits, as it drafts nothing else, and never first, where it does what a drafting does.
const lives = (from: State, most: number): readonly History[] =>
  STEPS.filter(
    (step) => step !== 'check' || (from.wish === 'accepted' && from !== FIRST),
  ).flatMap((step) => {
    const to = after(from, step);

    return [
      [step],
      ...(most > 1 && JSON.stringify(to) !== JSON.stringify(from)
        ? lives(to, most - 1).map((rest) => [step, ...rest])
        : []),
    ];
  });

const NAME = MemoryName.of('queues');
const SET = MemorySetId.of('set_1');
const WISH = MemoryProposalId.of('wish_1');

const fileOf = (text: string): MemoryFile =>
  MemoryFile.of({
    content: text,
    digest: createHash('sha256').update(text).digest('hex'),
    body: MemoryBody.of(text),
    repository: null,
    paths: [],
  });

// What a run asked its team to forget, which a person accepted.
const agreed = (): MemoryProposalSet => {
  const wished = MemoryProposalSet.create({
    id: MemoryProposalSetId.of('proposals_1'),
    taskId: TASK,
    workspaceId: HOST_WORKSPACE,
  })
    .remember(
      MemoryProposal.forgetting({
        id: WISH,
        forgotten: {
          key: MemoryKey.parse('queues'),
          body: MemoryBody.of(AGREED),
          scope: MemoryScope.of({ teamId: TEAM }),
        },
        reason: 'The queue is gone.',
        provenance: MemoryProvenance.of({
          taskId: TASK,
          runId: RUNS.one,
          steps: [1],
          notes: [],
        }),
        recordedAt: BEGUN,
      }),
    )
    .accept({ runId: RUNS.one, id: WISH, by: PERSON, at: BEGUN });

  return MemoryProposalSet.rehydrate({
    ...partsOf(wished),
    version: 1,
  });
};

const partsOf = (set: MemoryProposalSet) => ({
  id: set.id,
  taskId: set.taskId,
  workspaceId: set.workspaceId,
  proposals: set.proposals,
  pullRequests: set.pullRequests,
  job: set.job,
  version: set.version,
  discarded: set.isDiscarded,
  failures: set.failures,
});

const wishOf = (
  proposal: MemoryProposal | undefined,
  stoodAt: (at: Date) => boolean,
): Wish | 'none' => {
  switch (proposal?.stage.kind) {
    case 'accepted':
      return 'accepted';
    case 'opened':
      return 'in a pull request';
    case 'merged':
      return 'forgotten';
    case 'closed':
      if (!proposal.teamWasFirst) {
        return 'dismissed';
      }

      return proposal.endingWhen(stoodAt(proposal.stage.at)) ===
        'removed_by_team'
        ? 'removed by the team'
        : 'left as it is';
    case 'proposed':
    case undefined:
      return 'none';
  }
};

const driven = async (history: History, observe: Observe): Promise<void> => {
  let hour = 0;
  let revisions = 0;
  const told: (() => Promise<void>)[] = [];
  // Whether the memory stood after each apply.
  const applies: { readonly at: Date; readonly stands: boolean }[] = [];
  const clock = {
    now: () => new Date(BEGUN.getTime() + hour * HOUR_MS),
    sleep: async () => undefined,
  };
  const transaction = { inTransaction: <T,>(work: () => Promise<T>) => work() };
  let folder: Folder = 'memory';
  const host = memoryHost({ [pathIn(folder)]: AGREED });
  const text = (): string | null => host.main[pathIn(folder)] ?? null;
  const proposals = storedProposals(agreed());
  const input = () => {
    const now = text();

    return {
      keys: { line: null, station: null },
      source: MemorySetSource.of({ repository: HANDBOOK, path: folder }),
      files: now === null ? [] : [{ name: NAME, file: fileOf(now) }],
      writable: true,
      lines: [],
      revisions: () => {
        revisions += 1;

        return MemoryRevisionId.of(`revision_${revisions}`);
      },
      at: clock.now(),
      by: ChangeActor.spotlight(HOST_WORKSPACE),
    };
  };
  let set = MemorySet.create({
    id: SET,
    workspaceId: HOST_WORKSPACE,
    teamId: TEAM,
    ...input(),
  });
  const sets = partial<MemorySetRepository>({
    withId: async (id) => (id.equals(SET) ? set : null),
    ofTeam: async (team) => (team.equals(TEAM) ? [set] : []),
    sending: async (folder) =>
      folder.workspaceId.equals(HOST_WORKSPACE) &&
      set.source?.equals(folder.source) === true
        ? [set]
        : [],
  });
  const reactions = new MemoryReactions(
    partial<ReviewsPort>({}),
    proposals.repository,
    sets,
    partial<MemoryRetirementRepository>({
      openedIn: async () => [],
    }),
    transaction,
    clock,
  );
  const drafting = new DraftMemoryPullRequests(
    proposals.repository,
    sets,
    host.port,
    partial<RunLinksPort>({ runPage: async () => null }),
    clock,
    transaction,
    QUIET,
    { report: () => undefined },
    telemetryInMemory(),
  );
  const checking = new CheckMemoryPullRequests(
    proposals.repository,
    partial<MemoryRetirementRepository>({ opened: async () => [] }),
    sets,
    partial<StandingMemoriesPort>({}),
    host.port,
    reactions,
    transaction,
    clock,
    QUIET,
  );
  const untilNothingIsDue = async (): Promise<void> => {
    for (let round = 0; round < ROUNDS; round += 1) {
      await drafting.processDue();
      await drafting.idle();
      hour += 1;
    }
  };
  const newest = () => itemAt(host.pulls, host.pulls.length - 1);
  const changes = (to: string | null): void => {
    host.committed(to === null ? {} : { [pathIn(folder)]: to });
  };
  const settles = async (merged: boolean): Promise<void> => {
    const pull = newest();

    if (pull?.state !== 'open') {
      return;
    }
    if (!merged) {
      pull.state = 'closed';
    } else if (!host.merged(pull)) {
      return;
    }

    await reactions.onPullRequestClosed({
      pullRequest: pull.url,
      merged,
      closedAt: null,
    });
  };
  const done = async (step: Step): Promise<void> => {
    switch (step) {
      case 'draft':
        await proposals.asksForADraft();
        return untilNothingIsDue();
      case 'check':
        await checking.check();
        return untilNothingIsDue();
      case 'rewrite':
        changes(rewritten(text()));
        return;
      case 'remove':
        changes(null);
        return;
      case 'move': {
        const now = text();

        if (now !== null) {
          folder = folder === 'memory' ? 'notes' : 'memory';
          changes(now);
        }
        return;
      }
      case 'apply': {
        set = set.update(input());
        applies.push({
          at: set.appliedAt,
          stands: set.standing(NAME) !== null,
        });
        const [event] = set.pullEvents();

        if (event instanceof MemorySetUpdated) {
          const { id, stood, gone } = event;
          const hears = () => reactions.onApplied({ id, stood, gone });

          told.push(hears);
          await hears();
        }
        return;
      }
      case 'merge':
        return settles(true);
      case 'close':
        return settles(false);
      case 'push': {
        const pull = newest();

        if (pull?.state === 'open') {
          host.pushedTo(pull);
        }
        return;
      }
      case 'hear it all again':
        for (const each of told) {
          await each();
        }
    }
  };

  set.pullEvents();

  for (const step of history) {
    hour += 1;
    await done(step);
  }

  observe('told', {
    wish: wishOf(
      proposals.now?.proposals[0],
      (at) => applies.filter((each) => each.at <= at).pop()?.stands ?? true,
    ),
    pulls: host.pulls.map((pull) => {
      const changed = Object.entries(host.changesOf(pull));
      const deletes = firstOf(changed);

      return {
        deletes:
          changed.length === 1 && deletes?.[1] === null ? deletes[0] : 'other',
        text: host.writtenOn(pull)[deletes?.[0] ?? ''],
        state: pull.state,
      };
    }),
  });
};

oracleProperty({
  id: 'memory-wishes',
  law: {
    statement:
      'A memory a person agreed to forget gets one pull request, which deletes its file, only while the text that person saw still stands: as the last apply left it, and on the main branch. Otherwise the next drafting closes the pull request it had. When the team changed the memory it lets the wish go and says so; when an apply removed the memory, the wish is fulfilled by the team. While the file is gone from the main branch and no apply has told whether it was removed or moved, the wish waits, and the hourly check looks again, also for a file the team brought back; once moved, the file is deleted where it is now. It is forgotten once its pull request merged or an apply removed the file it deletes, and dismissed once the team closed it. A pull request a person pushed to stays as it is, and so does the wish in it. A text the team brought back is the text the person saw. Hearing again of an old apply changes nothing.',
    authority:
      "MemoryProposalSet.outdated in memory-proposal-set.aggregate.ts: 'nobody decided to forget the new text, and one that is gone needs no pull request'. MemoryProposal.teamWasFirst in memory-proposal.entity.ts: 'the memory stood when this settled, or it did not' MemoryPullRequestsPort.draft: 'never deletes another text than the one decided on'. MemoryPullRequest in memory-pull-request.vo.ts: 'It is held once a person pushed to its branch: Spotlight then leaves it as it is'.",
    limits:
      'One wish of one task, in a folder Spotlight may write to: one it may not write to, other memories in the same pull request, lines that end another way, and that the apply itself asks for the next drafting, are in plain tests. An open pull request is looked at again only when something of its task is drafted, which each draft step here says is so. That a wish which waits beside other memories is left for the next apply or drafting is in a plain test. A code host that does not answer, and a change merged between the look at the main branch and the merge of the pull request, are not here: the host refuses that merge.',
  },
  owns: [
    'src/contexts/memory/application/services/draft-memory-pull-requests.service.ts#DraftMemoryPullRequests.withoutOutdated',
    'src/contexts/memory/domain/aggregates/memory-proposal-set.aggregate.ts#MemoryProposalSet.outdated',
    'src/contexts/memory/domain/services/memory-drafting.ts#isOutdated',
  ],
  histories: lives(FIRST, 6),
  label: (history) => history.join('; '),
  resolve: (history: History) => history,
  model: (history): Told => {
    const { wish, pulls } = history.reduce(after, FIRST);

    return { wish, pulls };
  },
  driver: noting(driven),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'told',
      'deletes only what the person agreed to forget',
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
      name: 'nothing is known of the wish',
      law: 'deletes only what the person agreed to forget',
      history: { enumerated: 0 },
      corrupt: saying('told', { wish: 'none', pulls: [] }),
    },
  ],
});
