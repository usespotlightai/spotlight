// What follows on GitHub from a canary that passed, whatever happens to its pull request meanwhile.
//
//   somebody pushes to the pull request before Spotlight merges it   // → nothing merges
//   a person merges it, or closes it, just before Spotlight would    // → nobody is told to merge it
//   somebody pushes to it and merges it just before Spotlight would   // → the person hears that an untested commit merged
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

// Spotlight takes up to six calls, and all of them again once it broke off at the last.
const STEPS = 12;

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
  { onPass: 'merge', confidence: 'high', happenings, heard: true },
  { onPass: 'merge', confidence: 'high', happenings, heard: false },
  { onPass: 'suggest', confidence: 'high', happenings, heard: false },
  { onPass: 'merge', confidence: 'medium', happenings, heard: true },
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

// What Spotlight saw last of the pull request, by itself or on GitHub.
interface Look {
  readonly state: OnGitHub['state'];
  // Null where it did not see the newest commit.
  readonly ran: boolean | null;
}

// What a notice asks a person to do, or says that Spotlight did.
type Told =
  | 'Spotlight merged it'
  | 'a commit merged that did not run'
  | 'Spotlight could not merge it'
  | 'Spotlight could not tell'
  | 'Spotlight did not try'
  | 'merge it'
  | 'decide on it'
  | 'only that it passed';

const toldIn = (headline: string): Told => {
  if (headline.includes('Spotlight merged')) {
    return 'Spotlight merged it';
  }
  if (headline.includes('merged with a commit')) {
    return 'a commit merged that did not run';
  }
  if (headline.includes('could not tell')) {
    return 'Spotlight could not tell';
  }
  if (headline.includes('did not try to merge')) {
    return 'Spotlight did not try';
  }
  if (headline.includes('could not merge')) {
    return 'Spotlight could not merge it';
  }
  if (headline.includes('merge or close')) {
    return 'decide on it';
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
  // Null once GitHub answered neither the merge nor the question after it.
  let look: Look | null = null;
  // Whether Spotlight asked GitHub to merge it, since it last took up the end of the canary.
  let asked = false;
  const merges: string[] = [];
  const told: string[] = [];

  pullRequests.stored.set(id, pullRequestOpened());

  const find = pullRequests.find.bind(pullRequests);

  Object.assign(pullRequests, {
    find: async (wanted: ConfigPullRequestId) => {
      const found = await find(wanted);

      asked = false;
      look = {
        state:
          found?.current === 'opened'
            ? 'open'
            : found?.current === 'merged'
              ? 'merged'
              : 'closed',
        ran: null,
      };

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
      now = now.state === 'open' ? { ...now, ran: false } : now;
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
        // Before it asked for the merge, what it heard still stands.
        look = asked ? null : look;
        await calls();
        look = { state: now.state, ran: now.ran };

        return {
          state: now.state,
          closedAt: null,
          head: now.ran ? 'commit_1' : 'commit_2',
        };
      },
      merged: async (_workspace, _at, head) => {
        asked = true;
        // A merge that fails may have been refused, or have lost its answer.
        look = null;
        await calls();
        if (now.state !== 'open' || !now.ran || refuses) {
          throw new Error('GitHub refused.');
        }
        merges.push(
          before.live.equals(OLD_LIVE)
            ? head
            : `${head}, on another live config`,
        );
        now = { ...now, state: 'merged' };
        if (losesAnswer) {
          throw new Error('No answer came.');
        }
      },
    }),
    {
      notify: async ({ headline, points }) => {
        await calls();

        const said = toldIn(headline);
        const warns = points.some((each) =>
          each.includes('a newer commit that the canary did not run'),
        );
        const open = look?.state === 'open';
        const advises = open && !asked && warns === (look?.ran === false);
        const isTrue: Record<Told, boolean> = {
          'Spotlight merged it': now.state === 'merged' && now.ran,
          'a commit merged that did not run':
            now.state === 'merged' && !now.ran,
          'Spotlight could not merge it': open && asked,
          'Spotlight did not try': open && !asked && look?.ran === null,
          'Spotlight could not tell': look === null,
          'merge it': advises,
          'decide on it': advises,
          'only that it passed':
            look !== null &&
            look.state !== 'open' &&
            (look.state === 'closed' || look.ran !== false),
        };

        told.push(
          isTrue[said]
            ? 'the truth'
            : `${said}${warns ? ', with a warning' : ''}, while it is ${now.state}${now.ran ? '' : ' with a newer commit'}`,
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
  // One that broke off twice goes on after the last step at which something happens here.
  observe(
    'steps past the last one tried',
    happenings.filter((each) => each.what === 'Spotlight breaks off').length > 1
      ? 0
      : Math.max(0, step - STEPS),
  );
};

oracleProperty({
  id: 'canary-merges',
  law: {
    statement:
      'After a canary passed, Spotlight merges only the commit that the canary ran, at most once, only where the line lets it and the pass is at high confidence, and only on the live config that the canary was compared with. The person is told once what became of the pull request, and it is true as of the last look at it. Spotlight is said to have merged it only if what merged is the commit that the canary ran; where another one merged, the person hears so. Nobody is asked to merge one that is merged or closed already, and whoever is asked hears of a newer commit that the canary did not run. All this also holds when a call to GitHub or a server broke off on the way.',
    authority:
      "conclude-canaries.service.ts: 'Only the commit the canary ran merges: a push after the approval stops it.', 'Checked last before the merge, and before any advice to merge: the pass is worth what the live config it was compared with still is.' and 'GitHub can have it closed before Spotlight hears of it.' conclude-canaries.service.spec.ts: 'advises no merge of a pull request that a person closed, also when GitHub cannot be reached'.",
    limits:
      'One pull request, one pass, and up to two things that happen meanwhile, each just before one call of a port; what follows a second break-off is not disturbed any more. A change in the last moment, between the check of the live config and the merge on GitHub, is not seen. Where GitHub does not say how the pull request stands, Spotlight goes by what it heard, and warns of no newer commit; where the line merges, it then does not try, and says so. One that a person merged a moment before Spotlight, with the commit that the canary ran, is told as merged by Spotlight, as the two cannot be told apart. The live change is to a field that the pull request leaves alone. A removal of an unused skill, which merges without a canary, is not here.',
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
      differs(
        'steps past the last one tried',
        'every step has something happen before it',
        seen(observations, 'steps past the last one tried'),
        0,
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
    {
      name: 'it takes more steps than were tried',
      law: 'every step has something happen before it',
      history: { enumerated: 1 },
      corrupt: saying('steps past the last one tried', 1),
    },
  ],
});
