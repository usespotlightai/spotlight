// What becomes of a memory Spotlight proposes to retire, while the team goes on changing its files.
//
//   propose; draft; merge          // → a pull request that deletes the file, and the memory forgotten
//   propose; rewrite; draft        // → no pull request: what was found is not about the new text, applied or not
import { createHash } from 'node:crypto';

import { MemoryReactions } from '@memory/application/events/handlers/memory-reactions.handler';
import type { ReviewsPort } from '@memory/application/ports/reviews.port';
import type { StandingMemoriesPort } from '@memory/application/ports/standing-memories.port';
import { CheckMemoryPullRequests } from '@memory/application/services/check-memory-pull-requests.service';
import { DraftMemoryRetirements } from '@memory/application/services/draft-memory-retirements.service';
import { RetirementProposals } from '@memory/application/services/retirement-proposals.service';
import { MemoryRetirement } from '@memory/domain/aggregates/memory-retirement.aggregate';
import { MemorySet } from '@memory/domain/aggregates/memory-set.aggregate';
import type { Memory } from '@memory/domain/entities/memory.entity';
import { MemorySetUpdated } from '@memory/domain/events/memory-set-updated.event';
import { MemoryRetirementVersionConflictError } from '@memory/domain/exceptions/memory-retirement-version-conflict.error';
import type { MemoryProposalSetRepository } from '@memory/domain/repositories/memory-proposal-set.repository';
import type { MemoryRetirementRepository } from '@memory/domain/repositories/memory-retirement.repository';
import type { MemorySetRepository } from '@memory/domain/repositories/memory-set.repository';
import { MemoryBody } from '@memory/domain/value-objects/memory-body';
import { MemoryFile } from '@memory/domain/value-objects/memory-file.vo';
import { MemoryName } from '@memory/domain/value-objects/memory-name.vo';
import { MemoryRevisionId } from '@memory/domain/value-objects/memory-revision-id.vo';
import { MemoryScope } from '@memory/domain/value-objects/memory-scope.vo';
import { MemorySetId } from '@memory/domain/value-objects/memory-set-id.vo';
import { MemorySetSource } from '@memory/domain/value-objects/memory-set-source.vo';
import { StandingMemory } from '@memory/domain/value-objects/standing-memory.vo';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { telemetryInMemory } from '@shared-kernel/application/ports/telemetry.fake-spec';
import { firstOf, itemAt } from '@shared-kernel/domain/item-at';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, type Observe, saying, seen } from './histories';
import { HANDBOOK, HOST_WORKSPACE, memoryHost } from './memory-host';

const TEAM = TeamId.of('team_1');
const SET = MemorySetId.of('set_1');
const BY = ChangeActor.spotlight(HOST_WORKSPACE);
const BEGUN = new Date('2026-01-01T00:00:00Z');
const HOUR_MS = 60 * 60 * 1000;
const DAY = 24;
const HELD_FOR = 90 * DAY;

type Folder = 'memory' | 'moved';

const pathIn = (folder: Folder): string => `${folder}/queues.md`;

const PLAIN = [
  // The usage check found that the memory as it stands does not help, or as it stood last once it is gone.
  'propose',
  'draft',
  'draft, while the team rewrites it',
  'draft, while the team removes it',
  // The team merges a change of its file, which an apply brings in later. Rewriting it again before that takes it back.
  'rewrite',
  'remove',
  'move the folder',
  // The newest pull request.
  'merge',
  'close',
  'apply',
  // Everything Spotlight was told so far reaches it once more.
  'hear it all again',
  // Spotlight looks at each pull request it still knows as open.
  'hourly check',
  '91 days',
] as const;

const STEPS = [
  ...PLAIN,
  // It is drafted, and Spotlight stops before it stores what it opened.
  'draft, and lose track of it',
  // A person pushes a commit of their own to the newest pull request.
  'push',
] as const;

type Step = (typeof STEPS)[number];
type History = readonly Step[];

type Standing =
  | { readonly is: 'waiting' }
  | { readonly is: 'in a pull request'; readonly pull: number }
  | { readonly is: 'forgotten'; readonly pull: number; readonly at: number }
  // Kept, and until which hour no other is proposed.
  | {
      readonly is: 'kept';
      readonly pull: number | null;
      readonly until: number;
    };

interface Pull {
  readonly deletes: string;
  readonly text: string;
  // It names the memory and says what was found about it.
  readonly why: string;
  readonly state: 'open' | 'merged' | 'closed';
  // A person pushed to it.
  readonly pushed: boolean;
  // Why Spotlight closed it, or left it to the person who pushed to it.
  readonly says: readonly string[];
}

type Answer =
  | 'proposed'
  | 'one waits'
  | 'already forgotten'
  | 'kept by the team'
  | 'no longer stands';

interface Told {
  readonly answers: readonly Answer[];
  readonly pulls: readonly Pull[];
  readonly retirements: readonly Standing[];
}

interface State extends Told {
  readonly hour: number;
  // The file on the main branch, or null when there is none.
  readonly text: string | null;
  readonly folder: Folder;
  // The file as the last apply left it: its revision, and where it is.
  readonly stands: { readonly revision: number; readonly text: string } | null;
  readonly sends: Folder;
  readonly revision: number;
  readonly about: readonly About[];
}

interface About {
  readonly revision: number;
  readonly text: string;
  readonly folder: Folder;
  // The pull request it opened, once it lost track of it.
  readonly lost: number | null;
}

// Each revision is found not to help for a reason of its own.
const whyOf = (revision: number): string =>
  `Revision ${revision} kept not helping.`;

const FIRST: State = {
  hour: 0,
  text: 'text 1',
  folder: 'memory',
  stands: { revision: 1, text: 'text 1' },
  sends: 'memory',
  revision: 1,
  about: [],
  answers: [],
  pulls: [],
  retirements: [],
};

const rewritten = (
  text: string | null,
  applied: string | null,
  revision: number,
): string =>
  applied !== null && text !== applied
    ? applied
    : text === null
      ? `text ${revision} again`
      : `text ${revision + 1}`;

// A memory whose pull request closed is kept while it stands, and forgotten once the team removed it.
const closedAt = (state: State, pull: number, at: number): Standing =>
  state.stands
    ? { is: 'kept', pull, until: at + HELD_FOR }
    : { is: 'forgotten', pull, at };

const applied = (state: State): State => {
  const { text, folder, stands, revision } = state;
  const same = stands !== null && stands.text === text;

  return {
    ...state,
    sends: folder,
    stands:
      text === null ? null : same ? stands : { revision: revision + 1, text },
    revision: text === null || same ? revision : revision + 1,
  };
};

const changed = (
  state: State,
  how: 'rewrite' | 'remove' | 'move the folder',
): State => {
  switch (how) {
    case 'rewrite':
      return {
        ...state,
        text: rewritten(state.text, state.stands?.text ?? null, state.revision),
      };
    case 'remove':
      return { ...state, text: null };
    case 'move the folder':
      return {
        ...state,
        folder: state.folder === 'memory' ? 'moved' : 'memory',
      };
  }
};

const answerOf = (state: State): Answer => {
  if (!state.stands) {
    return 'no longer stands';
  }

  const at = state.about
    .map((each) => each.revision)
    .lastIndexOf(state.stands.revision);
  const latest = itemAt(state.retirements, at);

  switch (latest?.is) {
    case 'waiting':
    case 'in a pull request':
      return 'one waits';
    case 'forgotten':
      return 'already forgotten';
    case 'kept':
      return latest.pull !== null && state.hour < latest.until
        ? 'kept by the team'
        : 'proposed';
    case undefined:
      return 'proposed';
  }
};

// What becomes of a waiting one whose pull request, opened before Spotlight lost track of it, the team settled.
const settledUnseen = (state: State, number: number): Standing | null => {
  switch (itemAt(state.pulls, number - 1)?.state) {
    case 'merged':
      return { is: 'forgotten', pull: number, at: state.hour };
    case 'closed':
      return closedAt(state, number, state.hour);
    case 'open':
    case undefined:
      return null;
  }
};

const withPull = (
  state: State,
  number: number,
  change: Partial<Pull>,
): State => ({
  ...state,
  pulls: state.pulls.map((each, at) =>
    at === number - 1 ? { ...each, ...change } : each,
  ),
});

const withRetirement = (
  state: State,
  at: number,
  standing: Standing,
  lost: number | null = null,
): State => ({
  ...state,
  retirements: state.retirements.map((each, one) =>
    one === at ? standing : each,
  ),
  about: state.about.map((each, one) =>
    one === at ? { ...each, lost } : each,
  ),
});

// A waiting one gets a pull request, only while the text it is about stands in the file it was found in: as the last
// apply left it, and on the main branch.
const draftedOne = (
  state: State,
  at: number,
  about: About,
  tracked: boolean,
): State => {
  const { stands } = state;
  const { lost } = about;
  const unseen = lost === null ? null : settledUnseen(state, lost);

  if (unseen) {
    return withRetirement(state, at, unseen);
  }

  const inPull = (next: State, pull: number): State =>
    tracked
      ? withRetirement(next, at, { is: 'in a pull request', pull })
      : withRetirement(next, at, { is: 'waiting' }, pull);

  // It is the person's now.
  if (lost !== null && itemAt(state.pulls, lost - 1)?.pushed === true) {
    return inPull(state, lost);
  }

  if (
    stands?.revision !== about.revision ||
    state.sends !== about.folder ||
    state.folder !== about.folder ||
    state.text !== stands.text
  ) {
    return withRetirement(
      lost === null ? state : withPull(state, lost, { state: 'closed' }),
      at,
      { is: 'kept', pull: null, until: state.hour },
    );
  }

  const { text } = stands;

  return lost === null
    ? inPull(
        {
          ...state,
          pulls: [
            ...state.pulls,
            {
              deletes: pathIn(about.folder),
              text,
              why: whyOf(about.revision),
              state: 'open',
              pushed: false,
              says: [],
            },
          ],
        },
        state.pulls.length + 1,
      )
    : inPull(withPull(state, lost, { text }), lost);
};

const drafted = (
  state: State,
  meanwhile: 'rewrite' | 'remove' | null,
  tracked = true,
): State => {
  const next = state.about.reduce(
    (all, about, at) =>
      itemAt(all.retirements, at)?.is === 'waiting'
        ? draftedOne(all, at, about, tracked)
        : all,
    state,
  );

  // It opened one, or wrote once more to one it had lost track of.
  const wrote =
    next.pulls.length > state.pulls.length ||
    state.about.some(({ lost }, at) => {
      const pull = lost === null ? null : itemAt(next.pulls, lost - 1);

      return (
        itemAt(state.retirements, at)?.is === 'waiting' &&
        pull?.state === 'open' &&
        !pull.pushed
      );
    });

  return meanwhile !== null && wrote ? applied(changed(next, meanwhile)) : next;
};

// A pull request that is still open ends once the team rewrote, moved or removed the memory, as the last apply left it. One a
// person pushed to stays open, and nothing follows it any more.
const checked = (state: State): State =>
  state.retirements.reduce((all, each, at) => {
    const about = itemAt(all.about, at);

    if (
      each.is !== 'in a pull request' ||
      !about ||
      (all.stands?.text === about.text && all.sends === about.folder)
    ) {
      return all;
    }

    const pushed = itemAt(all.pulls, each.pull - 1)?.pushed === true;
    const why = !all.stands
      ? 'removed'
      : all.stands.text === about.text
        ? 'moved'
        : 'rewritten';
    const ended = withPull(all, each.pull, {
      says: [pushed ? `left, ${why}` : `closed, ${why}`],
      ...(pushed ? {} : { state: 'closed' }),
    });

    return withRetirement(ended, at, closedAt(all, each.pull, all.hour));
  }, state);

const settled = (state: State, how: 'merged' | 'closed'): State => {
  // The host says when: half an hour before Spotlight hears of it.
  const at = state.hour - 0.5;
  const number = state.pulls.length;
  const pull = itemAt(state.pulls, number - 1);

  if (
    pull?.state !== 'open' ||
    // The host does not merge the deletion of a file that changed or moved since.
    (how === 'merged' &&
      state.text !== null &&
      (pathIn(state.folder) !== pull.deletes || state.text !== pull.text))
  ) {
    return state;
  }

  return {
    ...state,
    text: how === 'merged' ? null : state.text,
    pulls: [...state.pulls.slice(0, -1), { ...pull, state: how }],
    retirements: state.retirements.map((each) =>
      each.is === 'in a pull request' && each.pull === number
        ? how === 'merged'
          ? { is: 'forgotten', pull: number, at }
          : closedAt(state, number, at)
        : each,
    ),
  };
};

const after = (before: State, step: Step): State => {
  const state = { ...before, hour: before.hour + 1 };

  switch (step) {
    case 'propose': {
      const answer = answerOf(state);

      return {
        ...state,
        answers: [...state.answers, answer],
        ...(answer === 'proposed' && state.stands
          ? {
              about: [
                ...state.about,
                {
                  revision: state.stands.revision,
                  text: state.stands.text,
                  folder: state.sends,
                  lost: null,
                },
              ],
              retirements: [...state.retirements, { is: 'waiting' }],
            }
          : {}),
      };
    }
    case 'draft':
      return drafted(state, null);
    case 'draft, and lose track of it':
      return drafted(state, null, false);
    case 'push':
      return itemAt(state.pulls, state.pulls.length - 1)?.state === 'open'
        ? withPull(state, state.pulls.length, { pushed: true })
        : state;
    case 'draft, while the team rewrites it':
      return drafted(state, 'rewrite');
    case 'draft, while the team removes it':
      return drafted(state, 'remove');
    case 'rewrite':
    case 'remove':
    case 'move the folder':
      return changed(state, step);
    case 'merge':
      return settled(state, 'merged');
    case 'close':
      return settled(state, 'closed');
    case 'apply':
      return applied(state);
    case 'hear it all again':
      return state;
    case 'hourly check':
      return checked(state);
    case '91 days':
      return { ...state, hour: state.hour + 91 * DAY };
  }
};

const endOf = (history: History): State => history.reduce(after, FIRST);

// Every history that begins so and goes on for up to that many of these steps, each of which but the last changes
// something besides the time.
const lives = (
  begun: History,
  steps: readonly Step[],
  most: number,
): readonly History[] => {
  const worth = (from: State, to: State, step: Step): boolean =>
    step === '91 days'
      ? from.retirements.some((each) => each.is === 'kept')
      : JSON.stringify({ ...to, hour: 0 }) !==
        JSON.stringify({ ...from, hour: 0 });
  const on = (from: State, left: number): readonly History[] =>
    steps.flatMap((step) => {
      const to = after(from, step);

      return [
        [step],
        ...(left > 1 && worth(from, to, step)
          ? on(to, left - 1).map((rest) => [step, ...rest])
          : []),
      ];
    });

  return on(endOf(begun), most).map((rest) => [...begun, ...rest]);
};

const AGAIN: History = ['propose', 'draft', 'close', '91 days', 'propose'];

const fileOf = (text: string): MemoryFile =>
  MemoryFile.of({
    content: text,
    digest: createHash('sha256').update(text).digest('hex'),
    body: MemoryBody.of(text),
    repository: null,
    paths: [],
  });

const NAME = MemoryName.of('queues');

const storedSet = (set: MemorySet): MemorySet =>
  MemorySet.rehydrate({
    id: set.id,
    workspaceId: set.workspaceId,
    teamId: set.teamId,
    place: set.place,
    source: set.source,
    writable: set.writable,
    memories: set.memories,
    appliedAt: set.appliedAt,
    version: set.version + 1,
  });

const storedRetirement = (retirement: MemoryRetirement): MemoryRetirement =>
  MemoryRetirement.rehydrate({
    id: retirement.id,
    workspaceId: retirement.workspaceId,
    teamId: retirement.teamId,
    setId: retirement.setId,
    name: retirement.name,
    key: retirement.key,
    revisionId: retirement.revisionId,
    reason: retirement.reason,
    repository: retirement.repository,
    path: retirement.path,
    proposedAt: retirement.proposedAt,
    stage: retirement.stage,
    version: retirement.version + 1,
  });

const retirementsInMemory = () => {
  let all: readonly MemoryRetirement[] = [];
  let losesTrack = false;
  const opened = () => all.filter((each) => each.stage.kind === 'opened');

  return {
    get all() {
      return all;
    },
    // Spotlight stops before it stores that it opened a pull request.
    set losesTrack(loses: boolean) {
      losesTrack = loses;
    },
    repository: partial<MemoryRetirementRepository>({
      withId: async (id) => all.find((each) => each.id.equals(id)) ?? null,
      withIdLocked: async (id) =>
        all.find((each) => each.id.equals(id)) ?? null,
      latestOf: async (team, revisions) =>
        revisions.flatMap(
          (revision) =>
            all
              .filter(
                (each) =>
                  each.teamId.equals(team) && each.revisionId.equals(revision),
              )
              .pop() ?? [],
        ),
      openedIn: async (url) =>
        opened().filter((each) => each.pullRequest?.url.equals(url)),
      opened: async () => opened(),
      nextDueJob: async (now) =>
        all.find((each) => each.job?.isDue(now)) ?? null,
      save: async (saved) => {
        const found = all.find((each) => each.id.equals(saved.id));

        if ((found?.version ?? 0) !== saved.version) {
          throw new MemoryRetirementVersionConflictError(saved.id.value);
        }
        if (losesTrack && saved.stage.kind === 'opened') {
          throw new Error('Spotlight stopped');
        }

        all = found
          ? all.map((each) => (each === found ? storedRetirement(saved) : each))
          : [...all, storedRetirement(saved)];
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

const ANSWERS: readonly (readonly [string, Answer])[] = [
  ['already waits', 'one waits'],
  ['already forgotten', 'already forgotten'],
  ['the team kept', 'kept by the team'],
  ['no longer stands', 'no longer stands'],
];

const SAID: readonly (readonly [string, string])[] = [
  [
    'Spotlight closed this pull request: the team changed `queues` after it opened',
    'closed, rewritten',
  ],
  [
    'Spotlight closed this pull request: the team moved `queues` to another folder after it opened',
    'closed, moved',
  ],
  [
    "Spotlight closed this pull request: `queues` is no longer in the team's memories",
    'closed, removed',
  ],
  [
    'The team changed `queues` after this pull request opened',
    'left, rewritten',
  ],
  [
    'The team moved `queues` to another folder after this pull request opened',
    'left, moved',
  ],
  ["`queues` is no longer in the team's memories.", 'left, removed'],
];

const numberOf = (url: string): number => Number(url.split('/').pop());

const driven = async (history: History, observe: Observe): Promise<void> => {
  let hour = 0;
  let ids = 0;
  let revisions = 0;
  let folder: Folder = 'memory';
  let meanwhile: (() => Promise<void>) | null = null;
  const answers: string[] = [];
  const told: (() => Promise<void>)[] = [];
  const now = () => new Date(BEGUN.getTime() + hour * HOUR_MS);
  const clock = { now, sleep: async () => undefined };
  const transaction = { inTransaction: <T,>(work: () => Promise<T>) => work() };
  const host = memoryHost({ [pathIn(folder)]: 'text 1' }, async (point) => {
    const change = meanwhile;

    if (point === 'written' && change) {
      meanwhile = null;
      await change();
    }
  });
  const textOnMain = (): string | null => host.main[pathIn(folder)] ?? null;
  const input = () => {
    const text = textOnMain();

    return {
      keys: { line: null, station: null },
      source: MemorySetSource.of({ repository: HANDBOOK, path: folder }),
      files: text === null ? [] : [{ name: NAME, file: fileOf(text) }],
      writable: true,
      lines: [],
      revisions: () => {
        revisions += 1;

        return MemoryRevisionId.of(`revision_${revisions}`);
      },
      at: now(),
      by: BY,
    };
  };
  const created = MemorySet.create({
    id: SET,
    workspaceId: HOST_WORKSPACE,
    teamId: TEAM,
    ...input(),
  });
  let set = storedSet(created);
  // Every revision there was, the newest last.
  const stood: Memory[] = [...created.memories];

  const sets = partial<MemorySetRepository>({
    withId: async (id) => (id.equals(set.id) ? set : null),
  });
  const retirements = retirementsInMemory();
  const proposalSets = partial<MemoryProposalSetRepository>({
    writtenTo: async () => [],
    holding: async () => [],
    stalled: async () => [],
    withOpenPullRequests: async () => [],
  });
  const reactions = new MemoryReactions(
    partial<ReviewsPort>({}),
    proposalSets,
    sets,
    retirements.repository,
    transaction,
    clock,
  );
  const memories = partial<StandingMemoriesPort>({
    withRevisions: async (asked) =>
      stood
        .filter((each) => asked.some((one) => one.equals(each.revisionId)))
        .map((each) =>
          StandingMemory.of({
            revisionId: each.revisionId,
            workspaceId: HOST_WORKSPACE,
            setId: SET,
            key: set.keyOf(NAME),
            scope: MemoryScope.of({ teamId: TEAM }),
            body: each.file.body,
            content: each.file.content,
            digest: each.file.digest,
            stoodFrom: each.stoodFrom,
            stoodUntil:
              set.standing(NAME)?.revisionId.equals(each.revisionId) === true
                ? null
                : set.appliedAt,
          }),
        ),
  });
  const proposals = new RetirementProposals(
    memories,
    sets,
    retirements.repository,
    transaction,
    {
      generate: () => {
        ids += 1;

        return `retired${ids}`;
      },
    },
    clock,
  );
  const checking = new CheckMemoryPullRequests(
    proposalSets,
    retirements.repository,
    sets,
    memories,
    host.port,
    reactions,
    transaction,
    clock,
    QUIET,
  );
  const drafting = new DraftMemoryRetirements(
    retirements.repository,
    sets,
    host.port,
    clock,
    transaction,
    QUIET,
    { report: () => undefined },
    telemetryInMemory(),
  );
  const hears = (what: () => Promise<void>): Promise<void> => {
    told.push(what);

    return what();
  };
  const applies = async (): Promise<void> => {
    const next = set.update(input());
    const [event] = next.pullEvents();

    set = storedSet(next);
    stood.push(
      ...set.memories.filter(
        (each) => !stood.some((one) => one.revisionId.equals(each.revisionId)),
      ),
    );

    if (event instanceof MemorySetUpdated) {
      const { id, stood, gone } = event;

      await hears(() => reactions.onApplied({ id, stood, gone }));
    }
  };
  const changes = (how: 'rewrite' | 'remove' | 'move the folder'): void => {
    const text = textOnMain();

    switch (how) {
      case 'rewrite':
        host.committed({
          [pathIn(folder)]: rewritten(
            text,
            set.standing(NAME)?.file.content ?? null,
            revisions,
          ),
        });
        break;
      case 'remove':
        host.committed({});
        break;
      case 'move the folder':
        folder = folder === 'memory' ? 'moved' : 'memory';
        host.committed(text === null ? {} : { [pathIn(folder)]: text });
        break;
    }
  };
  const drafts = async (change: 'rewrite' | 'remove' | null): Promise<void> => {
    meanwhile =
      change === null
        ? null
        : () => {
            changes(change);

            return applies();
          };
    await drafting.processDue();
    await drafting.idle();
    meanwhile = null;
  };
  const settles = async (merged: boolean): Promise<void> => {
    const pull = itemAt(host.pulls, host.pulls.length - 1);

    if (pull?.state !== 'open') {
      return;
    }
    if (!merged) {
      pull.state = 'closed';
    } else if (!host.merged(pull)) {
      return;
    }

    const closedAt = new Date(now().getTime() - HOUR_MS / 2).toISOString();

    await hears(() =>
      reactions.onPullRequestClosed({
        pullRequest: pull.url,
        merged,
        closedAt,
      }),
    );
  };
  const done = async (step: Step): Promise<void> => {
    switch (step) {
      case 'propose': {
        const outcome = await proposals.propose({
          workspaceId: HOST_WORKSPACE.value,
          teamId: TEAM.value,
          revisionId: itemAt(stood, stood.length - 1)?.revisionId.value ?? '',
          reason: whyOf(revisions),
        });

        answers.push(
          outcome.outcome === 'proposed'
            ? 'proposed'
            : (ANSWERS.find(([words]) => outcome.reason.includes(words))?.[1] ??
                outcome.reason),
        );
        return;
      }
      case 'draft':
        return drafts(null);
      case 'draft, while the team rewrites it':
        return drafts('rewrite');
      case 'draft, while the team removes it':
        return drafts('remove');
      case 'rewrite':
      case 'remove':
      case 'move the folder':
        changes(step);
        return;
      case 'draft, and lose track of it':
        retirements.losesTrack = true;
        await drafts(null);
        retirements.losesTrack = false;
        return;
      case 'push': {
        const pull = itemAt(host.pulls, host.pulls.length - 1);

        if (pull?.state === 'open') {
          host.pushedTo(pull);
        }
        return;
      }
      case 'merge':
        return settles(true);
      case 'close':
        return settles(false);
      case 'apply':
        return applies();
      case 'hear it all again':
        for (const each of told) {
          await each();
        }
        return;
      case 'hourly check':
        return checking.check();
      case '91 days':
        hour += 91 * DAY;
    }
  };

  for (const step of history) {
    hour += 1;
    await done(step);
  }

  observe('told', {
    answers,
    pulls: host.pulls.map((pull) => {
      const changed = Object.entries(host.changesOf(pull));
      const deletes = firstOf(changed);

      return {
        deletes:
          deletes?.[1] === null && changed.length === 1 ? deletes[0] : 'other',
        text: host.writtenOn(pull)[deletes?.[0] ?? ''],
        why:
          pull.title === 'Forget: queues'
            ? (/Revision \d+ kept not helping\./.exec(pull.body ?? '')?.[0] ??
              pull.body)
            : pull.title,
        state: pull.state,
        pushed: host.isPushedTo(pull),
        says: pull.comments.map(
          (each) => SAID.find(([words]) => each.startsWith(words))?.[1] ?? each,
        ),
      };
    }),
    retirements: retirements.all.map(({ standing, stage }) => {
      const pull = standing.pullRequest && numberOf(standing.pullRequest.value);

      switch (standing.kind) {
        case 'waiting':
          return pull === null
            ? { is: 'waiting' }
            : { is: 'in a pull request', pull };
        case 'forgotten':
          return {
            is: 'forgotten',
            pull,
            at:
              stage.kind === 'merged'
                ? (stage.at.getTime() - BEGUN.getTime()) / HOUR_MS
                : null,
          };
        case 'kept':
          return {
            is: 'kept',
            pull,
            until: (standing.heldUntil.getTime() - BEGUN.getTime()) / HOUR_MS,
          };
      }
    }),
  });
};

oracleProperty({
  id: 'memory-retirements',
  law: {
    statement:
      'A retirement opens one pull request, which deletes the file of its memory, only while the text it was found on still stands in that file, as the last apply left it and on the main branch. Otherwise it ends with none, and the memory may be proposed again. The memory is forgotten once that pull request merged, and kept once it closed, or forgotten when no file was left by then. The hourly check closes an open one once an apply rewrote, moved or removed the memory, and says why. It leaves one a person pushed to open, says so once, and follows it no more. Until then no other retirement of the same text is proposed, nor once it was forgotten, nor for 90 days after the team kept it. A text that no longer stands is not proposed. Hearing again of an old apply, merge or close changes nothing. One whose pull request Spotlight opened and lost track of takes it up again: it settles as the team settled it, closes it when the text no longer stands, and leaves it to the team once a person pushed to it.',
    authority:
      "MemoryRetirement in memory-retirement.aggregate.ts: 'A proposal to retire a memory that kept not helping: a pull request that deletes its file from the folder its memory set sends. It settles when the pull request merges or closes. Spotlight closes it itself once the team changed, moved or removed the memory, or leaves it to the person who pushed to it.' memory-retirement.aggregate.spec.ts: 'is proposed only for a memory that stands, in a folder Spotlight can write to', and 'is refused while another waits, once one forgot the memory, and for 90 days after the team closed its pull request'. That a text rewritten before its pull request opened is left alone is the code's own rule.",
    limits:
      'One memory of one set, in a folder Spotlight may write to: one it may no longer write to, a set that was deleted, and one that moved to another repository are in plain tests. A rewrite that merged after the pull request opened, and that no apply brought in yet, does not close it: the host refuses to merge the deletion of a changed file. It loses track at most once in a history unless something else changed between. A pull request reopened after it was closed, a host that does not answer, and the moment between the last look at the memory and the store are not here.',
  },
  owns: [
    'src/contexts/memory/domain/aggregates/memory-retirement.aggregate.ts#MemoryRetirement.propose',
    'src/contexts/memory/domain/aggregates/memory-retirement.aggregate.ts#MemoryRetirement.standing',
    'src/contexts/memory/domain/aggregates/memory-retirement.aggregate.ts#MemoryRetirement.pullRequestSettled',
    'src/contexts/memory/application/services/check-memory-pull-requests.service.ts#CheckMemoryPullRequests.outdated',
    'src/contexts/memory/domain/aggregates/memory-retirement.aggregate.ts#MemoryRetirement.changedIn',
    'src/contexts/memory/domain/aggregates/memory-retirement.aggregate.ts#MemoryRetirement.leftToTheTeam',
    'src/contexts/memory/application/services/draft-memory-retirements.service.ts#DraftMemoryRetirements.drafted',
    'src/contexts/memory/application/services/retirement-proposals.service.ts#RetirementProposals.proposed',
  ],
  // Before anything is proposed there is nothing to follow.
  histories: [
    ...lives(['propose'], PLAIN, 4),
    ...lives(['propose', 'draft, and lose track of it'], PLAIN, 4),
    ...lives(['propose', 'draft, and lose track of it', 'push'], STEPS, 3),
    ...lives(['propose', 'draft', 'push'], STEPS, 4),
    // A second one, after the team kept the memory once.
    ...lives(AGAIN, PLAIN, 3),
    ...lives([...AGAIN, 'draft'], PLAIN, 3),
  ],
  label: (history) => history.join('; '),
  resolve: (history: History) => history,
  model: (history): Told => {
    const { answers, pulls, retirements } = endOf(history);

    return { answers, pulls, retirements };
  },
  driver: noting(driven),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'told',
      'opens, forgets and keeps what the team decided',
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
      name: 'nothing was proposed',
      law: 'opens, forgets and keeps what the team decided',
      history: { enumerated: 0 },
      corrupt: saying('told', { answers: [], pulls: [], retirements: [] }),
    },
  ],
});
