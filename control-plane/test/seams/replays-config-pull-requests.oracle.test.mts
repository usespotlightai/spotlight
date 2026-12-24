import { FollowConfigPullRequests } from '@replays/application/services/follow-config-pull-requests.service';
// What Replays knows of the pull request that proposes a config, whatever order it hears of closes and reopenings in.
//
//   reopened at 11, then closed at 10 late  // → still open, and no person turned the config down
import { InMemoryConfigPullRequests } from '@replays/application/services/replays.fake-spec';
import { ConfigPullRequest } from '@replays/domain/aggregates/config-pull-request.aggregate';
import { BY, STATION } from '@replays/domain/replays.fake-spec';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { CandidateName } from '@replays/domain/value-objects/candidate-name.vo';
import { ConfigPullRequestId } from '@replays/domain/value-objects/config-pull-request-id.vo';
import { SearchId } from '@replays/domain/value-objects/search-id.vo';
import { StationFingerprint } from '@replays/domain/value-objects/station-fingerprint.vo';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { noting, saying, seen, sequences } from './histories';

type Following = ConstructorParameters<typeof FollowConfigPullRequests>;

const at = (hour: number): Date => new Date(Date.UTC(2026, 10, 11, hour));
const REPOSITORY = Repository.of('acme/platform');
const URL_7 = PullRequestUrl.of('https://github.com/acme/platform/pull/7');

// What GitHub did to it, opened at 8.
const EVENTS = {
  'closed at 10': { hour: 10, merged: false },
  'reopened at 11': { hour: 11, merged: null },
  'closed again at 12': { hour: 12, merged: false },
  'reopened again at 12, in the same second': { hour: 12, merged: null },
  'merged at 13': { hour: 13, merged: true },
} as const;

type Event = keyof typeof EVENTS;

const NAMES = [
  'closed at 10',
  'reopened at 11',
  'closed again at 12',
  'reopened again at 12, in the same second',
  'merged at 13',
] as const satisfies readonly Event[];

const openedAt8 = (): ConfigPullRequest => {
  const opened = ConfigPullRequest.pick({
    id: ConfigPullRequestId.of('pr_1'),
    searchId: SearchId.of('search_1'),
    candidateId: CandidateId.of('candidate_1'),
    station: STATION,
    stationKey: 'build',
    candidateName: CandidateName.rehydrate('terse'),
    lineKey: 'delivery',
    source: { repository: REPOSITORY, path: 'teams/core/delivery.tf' },
    at: at(7),
    by: BY,
  }).open(
    {
      url: URL_7,
      number: 7,
      hostId: 707,
      repository: REPOSITORY,
      basedOn: StationFingerprint.of('d'.repeat(64)),
      proposing: StationFingerprint.of('e'.repeat(64)),
    },
    at(8),
  );

  opened.pullEvents();

  return opened;
};

// Spotlight may have begun to close it before it hears anything.
const STARTS = ['opened', 'being closed by Spotlight'] as const;

oracleProperty({
  id: 'replays-config-pull-requests',
  law: {
    statement:
      'A pull request that proposes a config is as the last close, merge or reopening left it, in the order the GitHub context gives them, whatever order Replays hears of them in, and however often. The same holds while Spotlight is closing it, which is still open.',
    authority:
      "context-map.ts: the GitHub context owns a pull request's state, and no other context derives it again. pull-request-closed.integration-event.ts, at stateAt: 'each is later than the one before, however late it arrives'. config-pull-request.aggregate.spec.ts: 'records a merge on the code host while open, while closing, and after it closed for any reason', 'ignores a close on the code host once it merged or closed', and 'reopens once it closed'.",
    limits:
      'Spotlight begins no close between them, and why it closed is the last it heard, not the last there was. How the GitHub context orders them: pull-request-order.oracle.test.mts.',
  },
  owns: [
    'src/contexts/replays/domain/aggregates/config-pull-request.aggregate.ts#ConfigPullRequest.recordHostClose',
    'src/contexts/replays/domain/aggregates/config-pull-request.aggregate.ts#ConfigPullRequest.reopened',
    'src/contexts/replays/application/services/follow-config-pull-requests.service.ts#FollowConfigPullRequests.closedOnHost',
    'src/contexts/replays/application/services/follow-config-pull-requests.service.ts#FollowConfigPullRequests.reopenedOnHost',
  ],
  histories: STARTS.flatMap((start) =>
    sequences(NAMES, 5).map((events) => ({ start, events })),
  ),
  label: ({ start, events }) => [start, ...events].join('; '),
  resolve: (history) => history,
  model: ({ events }) => {
    const last = NAMES.filter((each) => events.includes(each)).pop();
    const { merged, hour } = last ? EVENTS[last] : { merged: null, hour: null };

    return merged === null
      ? { state: 'open', mergedAt: null }
      : merged
        ? { state: 'merged', mergedAt: hour }
        : { state: 'closed', mergedAt: null };
  },
  driver: noting(async ({ start, events }, observe) => {
    const stored = new InMemoryConfigPullRequests();

    stored.stored.set(
      'pr_1',
      start === 'opened' ? openedAt8() : openedAt8().closeAfterCanary(at(9)),
    );

    const following = new FollowConfigPullRequests(
      stored,
      partial<Following[1]>({ live: async () => null }),
      partial<Following[2]>({}),
      partial<Following[3]>({}),
      { inTransaction: (work) => work() },
      { now: () => at(20), sleep: async () => undefined },
    );

    for (const event of events) {
      const { hour, merged } = EVENTS[event];
      const heard = {
        workspaceId: STATION.workspaceId,
        repository: REPOSITORY,
        pullRequest: URL_7,
        hostId: 707,
        at: at(hour),
        // Its place in GitHub's order: the times of two of them can be the same, and their places never are.
        stateAt: new Date(at(hour).getTime() + NAMES.indexOf(event)),
      };

      await (merged === null
        ? following.reopenedOnHost(heard)
        : following.closedOnHost({ ...heard, merged }));
    }

    const kept = stored.stored.get('pr_1');

    observe('pull request', {
      state:
        kept?.current === 'opened' || kept?.current === 'closing'
          ? 'open'
          : kept?.current,
      mergedAt: kept?.mergedAt?.getUTCHours() ?? null,
    });
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no errors', seen(observations, 'error'), null) ??
    differs(
      'pull request',
      'as the last thing GitHub did left it',
      seen(observations, 'pull request'),
      expected,
    ) ??
    pass,
  calibrations: [
    {
      name: 'it fails',
      law: 'no errors',
      history: { enumerated: 1 },
      corrupt: saying('error', 'Error'),
    },
    {
      name: 'nothing is told',
      law: 'as the last thing GitHub did left it',
      history: { enumerated: 1 },
      corrupt: saying('pull request', 'nothing'),
    },
  ],
});
