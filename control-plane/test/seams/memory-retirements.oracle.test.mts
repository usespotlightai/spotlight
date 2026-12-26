// What becomes of a memory Spotlight proposes to retire, while the team goes on changing its files.
//
//   propose; draft; merge          // → a pull request that deletes the file, and the memory forgotten
//   propose; rewrite; draft        // → no pull request: what was found is not about the new text
import { createHash } from 'node:crypto';

import { MemoryReactions } from '@memory/application/events/handlers/memory-reactions.handler';
import type { ReviewsPort } from '@memory/application/ports/reviews.port';
import type { StandingMemoriesPort } from '@memory/application/ports/standing-memories.port';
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

const STEPS = [
  // The usage check found that the memory as it stands does not help, or as it stood last once it is gone.
  'propose',
  'draft',
  'draft, while the team rewrites it',
  'draft, while the team removes it',
  // The team merges a change of its file, and applies it.
  'rewrite',
  'remove',
  'move the folder',
  // The newest pull request.
  'merge',
  'close',
  'apply',
  // Everything Spotlight was told so far reaches it once more.
  'hear it all again',
  '91 days',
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
  readonly about: readonly {
    readonly revision: number;
    readonly folder: Folder;
  }[];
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

const rewritten = (text: string | null, revision: number): string =>
  text === null ? `text ${revision} again` : `text ${revision + 1}`;

const applied = (state: State): State => {
  const { text, folder, stands, revision } = state;
  const same = stands !== null && stands.text === text;
  const gone = stands !== null && text === null;

  return {
    ...state,
    sends: folder,
    stands:
      text === null ? null : same ? stands : { revision: revision + 1, text },
    revision: text === null || same ? revision : revision + 1,
    // The apply that removed the file settles what was open to delete it.
    retirements: state.retirements.map((each) =>
      gone && each.is === 'in a pull request'
        ? { is: 'forgotten', pull: each.pull, at: state.hour }
        : each,
    ),
  };
};

const changed = (
  state: State,
  how: 'rewrite' | 'remove' | 'move the folder',
): State => {
  switch (how) {
    case 'rewrite':
      return applied({ ...state, text: rewritten(state.text, state.revision) });
    case 'remove':
      return applied({ ...state, text: null });
    case 'move the folder':
      return applied({
        ...state,
        folder: state.folder === 'memory' ? 'moved' : 'memory',
      });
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

// Each waiting one gets a pull request, only while the text it is about stands in the file it was found in.
const drafted = (
  state: State,
  meanwhile: 'rewrite' | 'remove' | null,
): State => {
  let pulls = state.pulls;
  const retirements = state.retirements.map((each, at): Standing => {
    const about = itemAt(state.about, at);

    if (each.is !== 'waiting') {
      return each;
    }
    if (
      !about ||
      state.stands?.revision !== about.revision ||
      state.sends !== about.folder ||
      state.text === null
    ) {
      return { is: 'kept', pull: null, until: state.hour };
    }

    pulls = [
      ...pulls,
      {
        deletes: pathIn(about.folder),
        text: state.stands.text,
        why: whyOf(about.revision),
        state: 'open',
      },
    ];

    return { is: 'in a pull request', pull: pulls.length };
  });
  const next = { ...state, pulls, retirements };

  return meanwhile !== null && pulls.length > state.pulls.length
    ? changed(next, meanwhile)
    : next;
};

const settled = (state: State, how: 'merged' | 'closed'): State => {
  // The host says when: half an hour before Spotlight hears of it.
  const at = state.hour - 0.5;
  const number = state.pulls.length;
  const pull = itemAt(state.pulls, number - 1);

  if (
    pull?.state !== 'open' ||
    // The host does not merge the deletion of a file that changed since.
    (how === 'merged' &&
      state.text !== null &&
      pathIn(state.folder) === pull.deletes &&
      state.text !== pull.text)
  ) {
    return state;
  }

  return {
    ...state,
    text:
      how === 'merged' && pathIn(state.folder) === pull.deletes
        ? null
        : state.text,
    pulls: [...state.pulls.slice(0, -1), { ...pull, state: how }],
    retirements: state.retirements.map((each) =>
      each.is === 'in a pull request' && each.pull === number
        ? how === 'merged'
          ? { is: 'forgotten', pull: number, at }
          : { is: 'kept', pull: number, until: at + HELD_FOR }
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
                { revision: state.stands.revision, folder: state.sends },
              ],
              retirements: [...state.retirements, { is: 'waiting' }],
            }
          : {}),
      };
    }
    case 'draft':
      return drafted(state, null);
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
    case '91 days':
      return { ...state, hour: state.hour + 91 * DAY };
  }
};

const endOf = (history: History): State => history.reduce(after, FIRST);

// Every history of up to that many steps, each of which but the last changes something besides the time.
const lives = (most: number): readonly History[] => {
  const worth = (from: State, to: State, step: Step): boolean =>
    step === '91 days'
      ? from.retirements.some((each) => each.is === 'kept')
      : JSON.stringify({ ...to, hour: 0 }) !==
        JSON.stringify({ ...from, hour: 0 });
  const on = (from: State, left: number): readonly History[] =>
    STEPS.flatMap((step) => {
      const to = after(from, step);

      return [
        [step],
        ...(left > 1 && worth(from, to, step)
          ? on(to, left - 1).map((rest) => [step, ...rest])
          : []),
      ];
    });

  // Before anything is proposed there is nothing to follow.
  return on(after(FIRST, 'propose'), most - 1).map((rest) => [
    'propose',
    ...rest,
  ]);
};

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
  const opened = () => all.filter((each) => each.stage.kind === 'opened');

  return {
    get all() {
      return all;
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
      openedFor: async (set) =>
        opened().filter((each) => each.setId.equals(set)),
      nextDueJob: async (now) =>
        all.find((each) => each.job?.isDue(now)) ?? null,
      save: async (saved) => {
        const found = all.find((each) => each.id.equals(saved.id));

        if ((found?.version ?? 0) !== saved.version) {
          throw new MemoryRetirementVersionConflictError(saved.id.value);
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
  const reactions = new MemoryReactions(
    partial<ReviewsPort>({}),
    partial<MemoryProposalSetRepository>({
      writtenTo: async () => [],
      holding: async () => [],
    }),
    sets,
    retirements.repository,
    transaction,
    clock,
  );
  const proposals = new RetirementProposals(
    partial<StandingMemoriesPort>({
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
    }),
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
  const changes = async (
    how: 'rewrite' | 'remove' | 'move the folder',
  ): Promise<void> => {
    const text = textOnMain();

    switch (how) {
      case 'rewrite':
        host.committed({ [pathIn(folder)]: rewritten(text, revisions) });
        break;
      case 'remove':
        host.committed({});
        break;
      case 'move the folder':
        folder = folder === 'memory' ? 'moved' : 'memory';
        host.committed(text === null ? {} : { [pathIn(folder)]: text });
        break;
    }

    await applies();
  };
  const drafts = async (change: 'rewrite' | 'remove' | null): Promise<void> => {
    meanwhile = change === null ? null : () => changes(change);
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
        return changes(step);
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
      'A retirement opens one pull request, which deletes the file of its memory, only while the text it was found on still stands in that file. Otherwise it ends with none, and the memory may be proposed again. The memory is forgotten once that pull request merged, or once an apply removed the file, and kept once the team closed it. Until then no other retirement of the same text is proposed, nor once it was forgotten, nor for 90 days after the team kept it. A text that no longer stands is not proposed. Hearing again of an old apply, merge or close changes nothing.',
    authority:
      "MemoryRetirement in memory-retirement.aggregate.ts: 'A proposal to retire a memory that kept not helping: a pull request that deletes its file from the folder its memory set sends. It settles when the pull request merges or closes, or when an apply removes the file.' memory-retirement.aggregate.spec.ts: 'is proposed only for a memory that stands, in a folder Spotlight can write to', and 'is refused while another waits, once one forgot the memory, and for 90 days after the team closed its pull request'. That a text rewritten before its pull request opened is left alone is the code's own rule.",
    limits:
      'One memory of one set, in a folder Spotlight may write to: one it may no longer write to is in a plain test. A pull request that is open already stays open when the team rewrites, moves or removes the file: the host refuses to merge the deletion of a changed file, and a person closes it. A pull request reopened after it was closed, a person pushing to its branch, a host that does not answer, and the moment between the last look at the memory and the store are not here.',
  },
  owns: [
    'src/contexts/memory/domain/aggregates/memory-retirement.aggregate.ts#MemoryRetirement.propose',
    'src/contexts/memory/domain/aggregates/memory-retirement.aggregate.ts#MemoryRetirement.standing',
    'src/contexts/memory/domain/aggregates/memory-retirement.aggregate.ts#MemoryRetirement.pullRequestSettled',
    'src/contexts/memory/domain/aggregates/memory-retirement.aggregate.ts#MemoryRetirement.gone',
    'src/contexts/memory/application/services/draft-memory-retirements.service.ts#DraftMemoryRetirements.drafted',
    'src/contexts/memory/application/services/retirement-proposals.service.ts#RetirementProposals.proposed',
  ],
  histories: lives(6),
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
