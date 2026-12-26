// What follows on GitHub from a canary that passed, whatever happens to its pull request meanwhile.
//
//   somebody pushes to the pull request before Spotlight merges it   // → nothing merges
//   a person merges it, or closes it, just before Spotlight would    // → nobody is told to merge it
//   GitHub merges it, and its answer is lost                         // → the person is not told that it could not be merged
import {
  canaryOf,
  InMemoryCanaries,
  NEW_LIVE,
  OLD_LIVE,
  PROPOSED,
  readAs,
} from '@replays/application/services/canaries.fake-spec';
import { ConcludeCanaries } from '@replays/application/services/conclude-canaries.service';
import {
  InMemoryConfigPullRequests,
  TRANSACTION,
} from '@replays/application/services/replays.fake-spec';
import { ConfigPullRequest } from '@replays/domain/aggregates/config-pull-request.aggregate';
import { CanaryEnded } from '@replays/domain/events/canary-ended.event';
import { BY, STATION } from '@replays/domain/replays.fake-spec';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { CandidateName } from '@replays/domain/value-objects/candidate-name.vo';
import { ConfigPullRequestId } from '@replays/domain/value-objects/config-pull-request-id.vo';
import { SearchId } from '@replays/domain/value-objects/search-id.vo';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, type Observe, saying, seen } from './histories';

type Concluding = ConstructorParameters<typeof ConcludeCanaries>;

const WHAT = [
  'somebody pushes',
  'a person merges it',
  'a person closes it',
  'the live config changes',
  'the live config changes back',
  'GitHub refuses',
  'the answer is lost',
  'Spotlight breaks off',
] as const;

type What = (typeof WHAT)[number];

// One more than Spotlight takes when nothing breaks.
const STEPS = 9;

interface Happening {
  readonly what: What;
  // The call of a port just before which it happens.
  readonly at: number;
}

interface History {
  readonly onPass: 'merge' | 'suggest';
  readonly confidence: 'high' | 'medium';
  readonly happenings: readonly Happening[];
  // Whether Spotlight hears at once of what happens on GitHub.
  readonly heard: boolean;
}

const HAPPENINGS: readonly Happening[] = Array.from(
  { length: STEPS },
  (_, at) => WHAT.map((what) => ({ what, at: at + 1 })),
).flat();

const HISTORIES: readonly History[] = [
  [],
  ...HAPPENINGS.map((each) => [each]),
  ...HAPPENINGS.flatMap((first, at) =>
    HAPPENINGS.slice(at + 1).map((second) => [first, second]),
  ),
].flatMap((happenings) => [
  ...[true, false].map((heard) => ({
    onPass: 'merge' as const,
    confidence: 'high' as const,
    happenings,
    heard,
  })),
  ...(happenings.length < 2
    ? (
        [
          ['suggest', 'high'],
          ['merge', 'medium'],
        ] as const
      ).map(([onPass, confidence]) => ({
        onPass,
        confidence,
        happenings,
        heard: true,
      }))
    : []),
]);

const AT = new Date('2026-12-16T12:00:00Z');

const pullRequestOpened = (): ConfigPullRequest =>
  ConfigPullRequest.pick({
    id: ConfigPullRequestId.of('pr_one'),
    searchId: SearchId.of('search_1'),
    candidateId: CandidateId.of('candidate_1'),
    station: STATION,
    stationKey: 'build',
    candidateName: CandidateName.rehydrate('terse'),
    lineKey: 'delivery',
    source: {
      repository: Repository.of('acme/platform'),
      path: 'teams/core/delivery.tf',
    },
    at: AT,
    by: BY,
  }).open(
    {
      url: PullRequestUrl.of('https://github.com/acme/platform/pull/7'),
      number: 7,
      hostId: 707,
      repository: Repository.of('acme/platform'),
      basedOn: OLD_LIVE,
      proposing: PROPOSED,
    },
    AT,
  );

interface OnGitHub {
  readonly state: 'open' | 'closed' | 'merged';
  // Whether its newest commit is the one that the canary ran.
  readonly ran: boolean;
  readonly live: typeof OLD_LIVE;
}

// What a notice asks a person to do, or says that Spotlight did.
type Told =
  | 'Spotlight merged it'
  | 'Spotlight could not merge it'
  | 'merge it'
  | 'decide on it'
  | 'close it'
  | 'only that it passed';

const toldIn = (headline: string): Told => {
  if (headline.includes('Spotlight merged')) {
    return 'Spotlight merged it';
  }
  if (headline.includes('could not merge')) {
    return 'Spotlight could not merge it';
  }
  if (headline.includes('merge or close')) {
    return 'decide on it';
  }
  if (headline.includes('close the config pull request')) {
    return 'close it';
  }

  return /merge the config pull request|consider merging/.test(headline)
    ? 'merge it'
    : 'only that it passed';
};

const run = async (
  { onPass, confidence, happenings, heard }: History,
  observe: Observe,
): Promise<void> => {
  const canaries = new InMemoryCanaries(
    canaryOf('one', {
      onPass,
      aim: confidence === 'medium' ? 'pattern' : 'no-worse',
    }),
  );
  const pullRequests = new InMemoryConfigPullRequests();
  const id = 'pr_one';
  let now: OnGitHub = { state: 'open', ran: true, live: OLD_LIVE };
  let before = now;
  let refuses = false;
  let losesAnswer = false;
  let step = 0;
  // Whether it was open when Spotlight last looked, or last tried to merge it.
  let lookedOpen = true;
  let refused = false;
  const merges: string[] = [];
  const told: string[] = [];

  pullRequests.stored.set(id, pullRequestOpened());

  const find = pullRequests.find.bind(pullRequests);

  Object.assign(pullRequests, {
    find: async (wanted: ConfigPullRequestId) => {
      const found = await find(wanted);

      lookedOpen = found?.current === 'opened';

      return found;
    },
  });

  const endedByPerson = (state: 'closed' | 'merged'): void => {
    if (now.state !== 'open') {
      return;
    }
    now = { ...now, state };

    const stored = pullRequests.stored.get(id);

    if (heard && stored) {
      pullRequests.stored.set(
        id,
        stored.recordHostClose({ merged: state === 'merged', at: AT }),
      );
    }
  };
  const happens: Record<What, () => void> = {
    'somebody pushes': () => {
      now = { ...now, ran: false };
    },
    'a person merges it': () => {
      endedByPerson('merged');
    },
    'a person closes it': () => {
      endedByPerson('closed');
    },
    'the live config changes': () => {
      now = { ...now, live: NEW_LIVE };
    },
    'the live config changes back': () => {
      now = { ...now, live: OLD_LIVE };
    },
    'GitHub refuses': () => {
      refuses = true;
    },
    'the answer is lost': () => {
      losesAnswer = true;
    },
    'Spotlight breaks off': () => {
      throw new Error('Spotlight broke off.');
    },
  };
  // Something that happens just before a call comes too late for a check made before it.
  const calls = async (): Promise<void> => {
    step += 1;
    before = now;

    const due = happenings.filter((each) => each.at === step);

    for (const { what } of due.filter(
      (each) => each.what !== 'Spotlight breaks off',
    )) {
      happens[what]();
    }
    if (due.some((each) => each.what === 'Spotlight breaks off')) {
      happens['Spotlight breaks off']();
    }
  };

  await canaries.save(readAs(canaries.at('one'), { kind: 'pass', confidence }));

  const event = canaries.events.find((each) => each instanceof CanaryEnded);

  if (!event) {
    throw new Error('The canary did not end.');
  }

  const concluding = new ConcludeCanaries(
    canaries,
    pullRequests,
    partial<Concluding[2]>({ close: calls }),
    partial<Concluding[3]>({
      statusOf: async () => {
        // Where GitHub does not answer this either, nobody can know.
        lookedOpen = true;
        await calls();
        lookedOpen = now.state === 'open';

        return { state: now.state, closedAt: null };
      },
      merged: async (_workspace, _at, head) => {
        await calls();
        if (now.state !== 'open' || !now.ran || refuses) {
          lookedOpen = now.state === 'open';
          refused = true;
          throw new Error('GitHub refused.');
        }
        merges.push(
          before.live.equals(OLD_LIVE)
            ? head
            : `${head}, on another live config`,
        );
        now = { ...now, state: 'merged' };
        lookedOpen = false;
        if (losesAnswer) {
          throw new Error('No answer came.');
        }
      },
    }),
    {
      notify: async ({ headline }) => {
        await calls();

        const said = toldIn(headline);
        const isTrue: Record<Told, boolean> = {
          'Spotlight merged it': now.state === 'merged',
          'Spotlight could not merge it': lookedOpen,
          'merge it': lookedOpen && !refused,
          'decide on it': lookedOpen,
          'close it': lookedOpen,
          'only that it passed': now.state !== 'open',
        };

        told.push(
          isTrue[said] ? 'the truth' : `${said}, while it is ${now.state}`,
        );
      },
    },
    partial<Concluding[5]>({}),
    {
      liveComparison: async () => {
        await calls();

        return { fingerprint: now.live, status: { kind: 'pending' } };
      },
      check: async () => false,
    },
    TRANSACTION,
    { now: () => AT, sleep: async () => {} },
    partial<Concluding[9]>({ warn: () => undefined }),
  );

  // An event whose handling failed is delivered again.
  for (let delivery = 1; told.length === 0 && delivery <= 3; delivery += 1) {
    await concluding.ended(event).catch((error: unknown) => {
      if (!String(error).includes('broke off')) {
        throw error;
      }
    });
  }

  observe('merged', merges);
  observe('told', told);
  observe('steps past the last one tried', Math.max(0, step - STEPS));
};

oracleProperty({
  id: 'canary-merges',
  law: {
    statement:
      'After a canary passed, Spotlight merges only the commit that the canary ran, at most once, only where the line lets it and the pass is at high confidence, and only on the live config that the canary was compared with. The person is told once what became of the pull request, and it is true as of the last look at it: nobody is asked to merge one by hand that is merged or closed already, also when a call to GitHub or a server broke off on the way.',
    authority:
      "conclude-canaries.service.ts: 'Only the commit the canary ran merges: a push after the approval stops it.', 'Checked last before the merge, and before any advice to merge: the pass is worth what the live config it was compared with still is.' and 'GitHub can have it closed before Spotlight hears of it.' conclude-canaries.service.spec.ts: 'advises no merge of a pull request that a person closed, also when GitHub cannot be reached'.",
    limits:
      'One pull request, one pass, and up to two things that happen meanwhile, each just before one call of a port. A change in the last moment, between the check of the live config and the merge on GitHub, is not seen. Where a line only suggests the merge, or the confidence is medium, GitHub is not asked: Spotlight goes by what it heard, and does not see a newer commit. One that a person merged a moment before Spotlight is told as merged by Spotlight, as the two cannot be told apart. Where GitHub answers neither the merge nor the question after it, the person is told that it could not be merged. The live change is to a field that the pull request leaves alone. A removal of an unused skill, which merges without a canary, is not here.',
  },
  owns: [
    'src/contexts/replays/application/services/conclude-canaries.service.ts#ConcludeCanaries.ended',
  ],
  histories: HISTORIES,
  label: ({ onPass, confidence, happenings, heard }) =>
    `${onPass} on a pass at ${confidence} confidence${happenings.map(({ what, at }) => `; ${what} before step ${at}`).join('')}${heard ? '' : '; Spotlight has not heard of it yet'}`,
  resolve: (history) => history,
  // What Spotlight may merge: the commit that the canary ran, once, and only where the line lets it.
  model: ({ onPass, confidence }) =>
    onPass === 'merge' && confidence === 'high' ? ['commit_1'] : [],
  driver: noting(run),
  check: ({ happenings }, observations, mayMerge): Verdict => {
    const merged = seen(observations, 'merged');

    return (
      differs('error', 'no errors', seen(observations, 'error'), null) ??
      (JSON.stringify(merged) === '[]' && happenings.length > 0
        ? null
        : differs(
            'merged',
            'only the commit the canary ran merges, on the live config it was compared with',
            merged,
            mayMerge,
          )) ??
      differs(
        'told',
        'a person is told once, and the truth',
        seen(observations, 'told'),
        ['the truth'],
      ) ??
      pass
    );
  },
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 1 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'it merges twice',
      law: 'only the commit the canary ran merges, on the live config it was compared with',
      history: { enumerated: 1 },
      corrupt: saying('merged', ['commit_1', 'commit_1']),
    },
    {
      name: 'nobody is told',
      law: 'a person is told once, and the truth',
      history: { enumerated: 1 },
      corrupt: saying('told', []),
    },
  ],
});
