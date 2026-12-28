// Whether the live config has a change of a search, while each side writes its accents as one character or as a letter and a separate accent.
//
//   tested with a separate accent, live with a joined one  // → the merged change is in effect
//   the live config only gets its accents in the other form // → the open pull request stays open, the waiting pick stands
//   that change is undone                                  // → the station does not take it again
//   the live config has another accent, or none            // → another text: the pull request closes, the pick is declined
import { createHash } from 'node:crypto';

import { FollowConfigPullRequests } from '@replays/application/services/follow-config-pull-requests.service';
import {
  InMemoryConfigPullRequests,
  InMemoryReplays,
  QUIET,
  TRANSACTION,
} from '@replays/application/services/replays.fake-spec';
import { SearchSchedules } from '@replays/application/services/search-schedules.service';
import type { LiveConfig } from '@replays/application/services/station-configs.service';
import { ConfigPullRequest } from '@replays/domain/aggregates/config-pull-request.aggregate';
import { StationSearchSchedule } from '@replays/domain/aggregates/station-search-schedule.aggregate';
import { ConfigPullRequestReverted } from '@replays/domain/events/config-pull-request-reverted.event';
import {
  aSearch,
  BY,
  candidateOf,
  later,
  STATION,
} from '@replays/domain/replays.fake-spec';
import { inTheFormOf } from '@replays/domain/services/field-comparison';
import {
  waitedLiveOf,
  waitedPickOf,
} from '@replays/domain/services/waiting-picks';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { CandidateName } from '@replays/domain/value-objects/candidate-name.vo';
import { ConfigPullRequestId } from '@replays/domain/value-objects/config-pull-request-id.vo';
import { StationBlock } from '@replays/domain/value-objects/station-block.vo';
import { StationFingerprint } from '@replays/domain/value-objects/station-fingerprint.vo';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, sequences } from './histories';

type Following = ConstructorParameters<typeof FollowConfigPullRequests>;
type Scheduling = ConstructorParameters<typeof SearchSchedules>;

// Each text by hand, in both forms: the oracle joins nothing itself.
const TEXTS = {
  'the seed': {
    joined: 'Pr\u00fcfe es.',
    separate: 'Pru\u0308fe es.',
  },
  'the change': {
    joined: 'Pr\u00fcfe es, Jos\u00e9.',
    separate: 'Pru\u0308fe es, Jose\u0301.',
  },
  'another accent': {
    joined: 'Pr\u00fbfe es, Jos\u00e9.',
    separate: 'Pru\u0302fe es, Jose\u0301.',
  },
  'no accent': {
    joined: 'Prufe es, Jose.',
    separate: 'Prufe es, Jose.',
  },
} as const;

type Text = keyof typeof TEXTS;
type Form = 'joined' | 'separate';

interface Written {
  readonly text: Text;
  readonly form: Form;
}

const FORMS = ['joined', 'separate'] as const satisfies readonly Form[];

const LIVES: readonly Written[] = [
  ...(['the seed', 'the change', 'another accent'] as const).flatMap((text) =>
    FORMS.map((form) => ({ text, form })),
  ),
  { text: 'no accent', form: 'joined' },
];

const BEGINS = [
  'its pull request is open',
  'its pull request is merged',
  'the pull request that reverts it is merged',
  'its pick waits',
] as const;

interface History {
  readonly begins: (typeof BEGINS)[number];
  readonly seed: Form;
  readonly change: Form;
  // The live prompts, one after the other.
  readonly lives: readonly Written[];
  // Whether the team also changed a field that the change leaves alone.
  readonly beside: boolean;
  // A change tested before Spotlight joined accents keeps the form it was proposed in.
  readonly tested: 'before' | 'now';
}

const histories: readonly History[] = BEGINS.flatMap((begins) =>
  FORMS.flatMap((seed) =>
    FORMS.flatMap((change) =>
      [false, true].flatMap((beside) =>
        sequences(LIVES, begins === 'its pick waits' ? 1 : 3)
          .filter((lives) => lives.length > 0)
          .flatMap((lives) =>
            (['before', 'now'] as const).map((tested) => ({
              begins,
              seed,
              change,
              lives,
              beside,
              tested,
            })),
          ),
      ),
    ),
  ),
);

const blockWith = (prompt: string, beside = false): StationBlock =>
  StationBlock.of({
    key: 'build',
    name: 'Build',
    kind: 'work',
    prompt,
    ...(beside ? { judge: { claims: ['Sch\u00f6n.'] } } : {}),
  });

const fingerprintOf = (block: StationBlock): StationFingerprint =>
  StationFingerprint.of(
    createHash('sha256').update(JSON.stringify(block.value)).digest('hex'),
  );

const PICK = ConfigPullRequestId.of('pr_1');
const REVERT = ConfigPullRequestId.of('pr_2');
const PICKED = CandidateId.of('candidate_picked');
const REPOSITORY = Repository.of('acme/platform');
const SOURCE = { repository: REPOSITORY, path: 'teams/core/delivery.tf' };

const openedAs = (
  pullRequest: ConfigPullRequest,
  number: number,
  from: StationBlock,
  to: StationBlock,
): ConfigPullRequest =>
  pullRequest.open(
    {
      url: PullRequestUrl.of(`https://github.com/acme/platform/pull/${number}`),
      number,
      hostId: 100 + number,
      repository: REPOSITORY,
      basedOn: fingerprintOf(from),
      proposing: fingerprintOf(to),
    },
    later(2),
  );

const mergedOf = (pullRequest: ConfigPullRequest): ConfigPullRequest =>
  pullRequest.recordHostClose({
    merged: true,
    at: later(3),
    stateAt: later(3),
  });

// Terraform gives every text joined. There, the station has to know a change that was undone by its fingerprint, so as not to take it again.
const isKnownByFingerprint = (history: History): boolean =>
  history.begins === 'its pull request is merged' &&
  history.tested === 'now' &&
  history.seed === 'joined' &&
  !history.beside &&
  history.lives.every(({ form }) => form === 'joined');

// Undone by an apply, or at the end by a person on GitHub while the station still runs the change or the seed.
const isTurnedDown = (history: History): boolean | null =>
  isKnownByFingerprint(history)
    ? readBy(history).state === 'undone' ||
      ['the seed', 'the change'].includes(
        history.lives.slice(-1).map(({ text }) => text)[0],
      )
    : null;

// What a person who reads the prompts says of it.
const readBy = ({
  begins,
  lives,
}: History): { readonly state: string; readonly pick: string } => {
  const read = lives.map(({ text }) => text);

  if (begins === 'its pick waits') {
    return { state: 'none', pick: read[0] === 'the seed' ? 'stands' : 'gone' };
  }
  if (begins === 'its pull request is open') {
    return {
      state: read.every((text) => text === 'the seed' || text === 'the change')
        ? 'open'
        : 'closing',
      pick: 'none',
    };
  }

  const [from, to] =
    begins === 'its pull request is merged'
      ? (['the seed', 'the change'] as const)
      : (['the change', 'the seed'] as const);
  const inEffect = read.indexOf(to);

  return {
    state:
      inEffect === -1
        ? 'not in effect'
        : read.slice(inEffect).includes(from)
          ? 'undone'
          : 'in effect',
    pick: 'none',
  };
};

oracleProperty({
  id: 'config-accents',
  law: {
    statement:
      'Two ways to write the same accent are the same text. Whether the live config has a change of a search, still has what it was tested against, or has moved on, comes out the same whichever form the seed, the change and the live config have. A letter with another accent, or with none, is another text. On a line that Terraform applies, a change that was undone is remembered, so that the station does not take it again.',
    authority:
      'The owner, on 2026-12-28: é as one character and e with a separate accent count as the same text everywhere. Unicode Standard Annex 15: canonically equivalent strings. config-pull-request.aggregate.ts, at standingAgainst and liveSeen; waiting-picks.ts, at waitedPickOf.',
    limits:
      'One change of a prompt, whose text differs from the seed by more than its accents. Fingerprints and hashes keep the form a text has. That a change is remembered is held only where the seed and the live config are joined, and for a change tested since Spotlight joins its accents.',
  },
  owns: [
    'src/contexts/replays/domain/services/field-comparison.ts#sameField',
    'src/contexts/replays/domain/services/field-comparison.ts#inTheFormOf',
    'src/contexts/replays/domain/services/change-status.ts#changeStatusOf',
    'src/contexts/replays/application/services/search-schedules.service.ts#SearchSchedules.reverted',
    'src/contexts/replays/domain/services/waiting-picks.ts#waitedPickOf',
    'src/contexts/replays/application/services/follow-config-pull-requests.service.ts#FollowConfigPullRequests.lineChanged',
    'src/contexts/replays/domain/aggregates/config-pull-request.aggregate.ts#ConfigPullRequest.liveSeen',
  ],
  histories,
  label: ({ begins, seed, change, lives, beside, tested }) =>
    [
      begins,
      `tested ${tested}`,
      `seed ${seed}`,
      `change ${change}`,
      ...lives.map(({ text, form }) => `live: ${text}, ${form}`),
      ...(beside ? ['another field changed'] : []),
    ].join('; '),
  model: (history) => ({
    ...readBy(history),
    turnedDown: isTurnedDown(history),
  }),
  driver: noting(async (history, observe) => {
    const seed = blockWith(TEXTS['the seed'][history.seed]);
    const proposed = blockWith(TEXTS['the change'][history.change]);
    const change =
      history.tested === 'now'
        ? StationBlock.of(inTheFormOf(seed, proposed.value))
        : proposed;
    const memory = new InMemoryReplays();
    const pullRequests = new InMemoryConfigPullRequests();
    const search = aSearch();
    const candidates = [
      candidateOf(
        'live',
        search.seed.candidateId.value,
        null,
        null,
        fingerprintOf(seed),
        [],
        seed.value,
      ),
      candidateOf(
        'searched',
        PICKED.value,
        null,
        null,
        fingerprintOf(change),
        [],
        change.value,
      ),
    ];
    const lives = history.lives.map(({ text, form }) => {
      const block = blockWith(TEXTS[text][form], history.beside);

      return { block, fingerprint: fingerprintOf(block) };
    });

    memory.searches.set(search.id.value, search);
    for (const each of candidates) {
      memory.candidates.set(each.id.value, each);
    }

    if (history.begins === 'its pick waits') {
      const pick = { outcome: 'picked', candidateId: PICKED } as const;
      const again = waitedPickOf(
        pick,
        fingerprintOf(seed),
        waitedLiveOf(search, pick, candidates, lives[0]),
      );

      observe('state', 'none');
      observe('pick', again.outcome === 'picked' ? 'stands' : 'gone');
      observe('turned down', null);
      return;
    }

    const picked = openedAs(
      ConfigPullRequest.pick({
        id: PICK,
        searchId: search.id,
        candidateId: PICKED,
        station: STATION,
        stationKey: 'build',
        candidateName: CandidateName.rehydrate('terse'),
        lineKey: 'delivery',
        source: SOURCE,
        at: later(1),
        by: BY,
      }),
      1,
      seed,
      change,
    );
    const subject =
      history.begins === 'the pull request that reverts it is merged'
        ? REVERT
        : PICK;

    if (history.begins === 'its pull request is open') {
      pullRequests.stored.set(PICK.value, picked);
    } else if (history.begins === 'its pull request is merged') {
      pullRequests.stored.set(PICK.value, mergedOf(picked));
    } else {
      const inEffect = mergedOf(picked).liveSeen(
        { fingerprint: fingerprintOf(change), status: { kind: 'live' } },
        later(4),
      );

      pullRequests.stored.set(PICK.value, inEffect);
      pullRequests.stored.set(
        REVERT.value,
        mergedOf(
          openedAs(
            ConfigPullRequest.proposeRevert({
              id: REVERT,
              of: inEffect,
              lineKey: 'delivery',
              source: SOURCE,
              at: later(1),
              by: BY,
            }),
            2,
            change,
            seed,
          ),
        ),
      );
    }

    let live = lives[0];
    const following = new FollowConfigPullRequests(
      pullRequests,
      partial<Following[1]>({
        live: async () => partial<LiveConfig>(live),
      }),
      memory.searchRepository,
      memory.candidateRepository,
      TRANSACTION,
      { now: () => later(5), sleep: async () => undefined },
    );

    const schedules = new SearchSchedules(
      memory.scheduleRepository,
      memory.searchRepository,
      partial<Scheduling[2]>({ live: async () => partial<LiveConfig>(live) }),
      TRANSACTION,
      { now: () => later(5), sleep: async () => undefined },
      QUIET,
    );
    let turnedDown = false;
    const hears = async (): Promise<void> => {
      for (const event of pullRequests.events.splice(0)) {
        if (event instanceof ConfigPullRequestReverted) {
          await schedules.reverted(event);
          turnedDown =
            (
              await memory.scheduleRepository.ofStation(STATION.stationId)
            )?.hasRejected(fingerprintOf(change)) ?? false;
        }
      }
    };

    await memory.scheduleRepository.add(
      StationSearchSchedule.create({
        station: STATION,
        setId: search.setId,
        at: later(1),
      }),
    );
    for (const each of lives) {
      live = each;
      await following.lineChanged(STATION.lineId);
      await hears();
    }

    const kept = pullRequests.stored.get(subject.value);

    observe(
      'state',
      kept?.current === 'merged'
        ? kept.revert !== null
          ? 'undone'
          : kept.appliedAt === null
            ? 'not in effect'
            : 'in effect'
        : kept?.current === 'opened'
          ? 'open'
          : kept?.current,
    );
    observe('pick', 'none');

    if (kept?.current === 'merged' && kept.revert === null) {
      await following.revertedOnHost({
        workspaceId: STATION.workspaceId,
        repository: REPOSITORY,
        pullRequest: PullRequestUrl.of(
          `https://github.com/acme/platform/pull/${subject === PICK ? 1 : 2}`,
        ),
        hostId: subject === PICK ? 101 : 102,
        at: later(6),
        revertedBy: PullRequestUrl.of(
          'https://github.com/acme/platform/pull/9',
        ),
        reason: null,
      });
      await hears();
    }
    observe('turned down', isKnownByFingerprint(history) ? turnedDown : null);
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'state',
      'the pull request stands as the texts say, whatever form they have',
      seen(observations, 'state'),
      expected.state,
    ) ??
    differs(
      'pick',
      'the waiting pick stands while the texts are those it was tested against',
      seen(observations, 'pick'),
      expected.pick,
    ) ??
    differs(
      'turned down',
      'the station does not take a change again that was undone',
      seen(observations, 'turned down'),
      expected.turnedDown,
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
      name: 'the pull request is said to be another way',
      law: 'the pull request stands as the texts say, whatever form they have',
      history: { enumerated: 0 },
      corrupt: saying('state', 'nothing'),
    },
    {
      name: 'the pick is said to be another way',
      law: 'the waiting pick stands while the texts are those it was tested against',
      history: { enumerated: 0 },
      corrupt: saying('pick', 'nothing'),
    },
    {
      name: 'the change is said to be known otherwise',
      law: 'the station does not take a change again that was undone',
      history: { enumerated: 0 },
      corrupt: saying('turned down', 'nothing'),
    },
  ],
});
