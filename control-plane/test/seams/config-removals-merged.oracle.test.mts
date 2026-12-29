// A config pull request of Spotlight's that needs no canary, and who merges it, while people push to it or close it and servers die.
//
//   a person pushes before it is merged        // → Spotlight merges nothing, now or later
//   its answer is lost once it is merged       // → a later look asks for no second merge
//   the live config changes before it is read  // → it waits, and merges once that is back
import { QUIET } from '@replays/application/services/replays.fake-spec';
import type { StartCanary } from '@replays/application/services/start-canary.service';
import { StartProposedCanaries } from '@replays/application/services/start-proposed-canaries.service';
import type {
  LiveConfig,
  StationConfigs,
} from '@replays/application/services/station-configs.service';
import { ConfigPullRequest } from '@replays/domain/aggregates/config-pull-request.aggregate';
import { ConfigPullRequestOpened } from '@replays/domain/events/config-pull-request-opened.event';
import { BY, NOW, STATION } from '@replays/domain/replays.fake-spec';
import type { ConfigPullRequestRepository } from '@replays/domain/repositories/config-pull-request.repository';
import type { CanaryRoute } from '@replays/domain/value-objects/canary-route';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { CandidateName } from '@replays/domain/value-objects/candidate-name.vo';
import { CommitSha } from '@replays/domain/value-objects/commit-sha.vo';
import { ConfigPullRequestId } from '@replays/domain/value-objects/config-pull-request-id.vo';
import { SearchId } from '@replays/domain/value-objects/search-id.vo';
import { StationFingerprint } from '@replays/domain/value-objects/station-fingerprint.vo';
import { UpstreamError } from '@shared-kernel/application/errors/upstream.error';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { differs, oracleProperty, pass, type Verdict } from '@tanstack/oracles';

import { ConfigHost, type HostPoint } from './config-host';
import { noting, saying, seen } from './histories';
import { Servers } from './servers';

const POINTS = [
  'before its state is read',
  'before the live config is read',
  'before it is merged',
  'once it is merged',
] as const satisfies readonly (HostPoint | 'before the live config is read')[];

const KINDS = [
  'its server dies',
  'the step fails',
  'another server hears the news too',
  'a person pushes to it',
  'a person closes it',
  'the live config changes',
  'the live config changes for a while',
] as const;

const ROUTES = {
  'Spotlight merges the removal': {
    kind: 'unused-removal',
    days: 60,
    onPass: 'merge',
  },
  'Spotlight suggests the removal': {
    kind: 'unused-removal',
    days: 60,
    onPass: 'suggest',
  },
  'a canary judges it': { kind: 'canary', days: 9 },
  'a person judges it': { kind: 'person', because: 'undecidable', days: null },
  'it is for no canary': null,
} as const satisfies Record<string, CanaryRoute | null>;

type Route = keyof typeof ROUTES;

interface Incident {
  readonly kind: (typeof KINDS)[number];
  readonly point: (typeof POINTS)[number];
}

interface History {
  readonly route: Route;
  // Each waits for the one before it, then for its point, also in a later look; one whose point never comes does not happen.
  readonly incidents: readonly Incident[];
}

const INCIDENTS: readonly Incident[] = KINDS.flatMap((kind) =>
  POINTS.map((point) => ({ kind, point })),
);

const ONE: readonly (readonly Incident[])[] = [
  [],
  ...INCIDENTS.map((each) => [each]),
];

const histories: readonly History[] = [
  ...ONE,
  ...INCIDENTS.flatMap((first) => INCIDENTS.map((second) => [first, second])),
]
  .map((incidents): History => ({
    route: 'Spotlight merges the removal',
    incidents,
  }))
  .concat(
    (
      [
        'Spotlight suggests the removal',
        'a canary judges it',
        'a person judges it',
        'it is for no canary',
      ] as const
    ).flatMap((route) => ONE.map((incidents) => ({ route, incidents }))),
  );

// Looks: the news that it opened, then each check with the host while it stays open.
const CHECKS = 3;

// What the rule owes, told from the outside: whether it is merged after all, by whom it can be is no matter.
const owedMerge = ({ route, incidents }: History): boolean => {
  if (route !== 'Spotlight merges the removal') {
    return false;
  }

  const left = [...incidents];
  let isTheirs = false;
  let isClosed = false;
  let isMerged = false;
  let isLive = true;
  let returns = false;

  // False once the look ends there.
  const passes = (point: Incident['point']): boolean => {
    if (left.length === 0 || left[0].point !== point) {
      return true;
    }

    const [{ kind }] = left.splice(0, 1);

    switch (kind) {
      case 'its server dies':
      case 'the step fails':
        return false;
      case 'another server hears the news too':
        looks();
        return true;
      case 'a person pushes to it':
        isTheirs = true;
        return true;
      case 'a person closes it':
        isClosed ||= !isMerged;
        return true;
      case 'the live config changes':
        isLive = false;
        returns = false;
        return true;
      case 'the live config changes for a while':
        isLive = false;
        returns = true;
        return true;
    }
  };
  const isFree = (): boolean => !isTheirs && !isClosed && !isMerged;
  const looks = (): void => {
    if (!passes('before its state is read') || !isFree()) {
      return;
    }
    if (!passes('before the live config is read') || !isLive) {
      return;
    }
    if (passes('before it is merged') && isFree()) {
      isMerged = true;
      passes('once it is merged');
    }
  };

  for (let look = 0; look <= CHECKS; look += 1) {
    looks();
    isLive ||= returns;
  }

  return isMerged;
};

const BASED_ON = StationFingerprint.of('d'.repeat(64));

const PROPOSING = StationFingerprint.of('e'.repeat(64));

const ELSEWHERE = StationFingerprint.of('c'.repeat(64));

const BRANCH = 'spotlight/search-1-drop-a-skill';

oracleProperty({
  id: 'config-removals-merged',
  law: {
    statement:
      'Spotlight merges a config pull request without a canary only when it removes what no run used and the line says that such a removal is merged. It then merges the very commit it opened it with, never one with a commit of a person, and only when the live config it read last is the one the change is based on. It merges it once, whatever comes between: news that comes twice, two servers, an answer that is lost. One that could not be merged yet is merged at a later look, unless a person closed it or pushed to it.',
    authority:
      "start-proposed-canaries.service.ts, at merged and mergedLater; start-proposed-canaries.service.spec.ts: 'merges an unused skill’s removal at the commit it opened with, when the line’s onPass says merge'; canary-route.ts, on unused-removal, canary and person.",
    limits:
      'One pull request that is open already; that the host refuses a merge at another head is how GitHub answers. The live config may change after it is read and before the merge: that merges, as no one can ask both at once. How a canary starts is in canary-starts, how one ends in canary-merges, and what Spotlight comments is not here. When the later looks come is not here either.',
  },
  owns: [
    'src/contexts/replays/application/services/start-proposed-canaries.service.ts#StartProposedCanaries.pullRequestOpened',
    'src/contexts/replays/application/services/start-proposed-canaries.service.ts#StartProposedCanaries.mergedLater',
  ],
  histories,
  label: ({ route, incidents }) =>
    [route, ...incidents.map(({ kind, point }) => `${kind} ${point}`)].join(
      '; ',
    ),
  model: (history) => ({
    merges: owedMerge(history) ? 1 : 0,
    startsCanary: history.route === 'a canary judges it',
  }),
  driver: noting(async ({ route, incidents }: History, observe) => {
    const servers = new Servers();
    const left = [...incidents];
    const its = { live: BASED_ON, returns: false };
    let starts = 0;
    let isNews = true;
    const at = async (
      point: HostPoint | 'before the live config is read',
    ): Promise<void> => {
      if (left.length > 0 && left[0].point === point) {
        const [{ kind }] = left.splice(0, 1);

        await happens(kind);
      }
    };
    const host = new ConfigHost(at);
    const pull = host.opens(BRANCH, 'the line without the skill\n');
    const head = host.headOf(BRANCH) ?? '';
    const url = PullRequestUrl.of('https://github.com/acme/platform/pull/1');
    const canaryRoute: CanaryRoute | null = ROUTES[route];
    const pullRequest = ConfigPullRequest.pick({
      id: ConfigPullRequestId.of('pr_1'),
      searchId: SearchId.of('search_1'),
      candidateId: CandidateId.of('candidate_one'),
      station: STATION,
      stationKey: 'build',
      candidateName: CandidateName.rehydrate('drop-a-skill'),
      lineKey: 'delivery',
      source: {
        repository: Repository.of('acme/platform'),
        path: 'teams/core/delivery.tf',
      },
      at: NOW,
      by: BY,
    })
      .commit(CommitSha.of(head), [], NOW)
      .open(
        {
          url,
          number: pull.number,
          hostId: pull.hostId,
          repository: Repository.of('acme/platform'),
          basedOn: BASED_ON,
          proposing: PROPOSING,
        },
        NOW,
        canaryRoute,
      );
    const service = new StartProposedCanaries(
      partial<ConfigPullRequestRepository>({
        find: async (id) => (id.equals(pullRequest.id) ? pullRequest : null),
      }),
      partial<StartCanary>({
        start: async (id, approval) => {
          if (!id.equals(pullRequest.id) || approval.by !== 'spotlight') {
            throw new Error('a canary for another, or for a person');
          }
          starts += 1;

          return { outcome: 'refused', reason: 'canary-off', detail: null };
        },
      }),
      host.port,
      partial<StationConfigs>({
        live: async (line, station) => {
          await at('before the live config is read');

          return line.equals(STATION.lineId) &&
            station.equals(STATION.stationId)
            ? partial<LiveConfig>({ fingerprint: its.live })
            : null;
        },
      }),
      QUIET,
    );
    const look = (): Promise<void> =>
      servers.work(() =>
        isNews
          ? service.pullRequestOpened(
              new ConfigPullRequestOpened(
                pullRequest.id,
                STATION.workspaceId,
                STATION.teamId,
                STATION.stationId,
                PROPOSING,
                url,
                NOW,
              ),
            )
          : service.mergedLater(pullRequest),
      );
    const happens = async (kind: Incident['kind']): Promise<void> => {
      switch (kind) {
        case 'its server dies':
          return servers.dies();
        case 'the step fails':
          throw new UpstreamError('GitHub', 'answered 503', 503);
        case 'another server hears the news too':
          return look();
        case 'a person pushes to it':
          return host.pushed(BRANCH, 'a line of a person');
        case 'a person closes it':
          if (pull.state === 'open') {
            pull.state = 'closed';
          }
          return undefined;
        case 'the live config changes':
        case 'the live config changes for a while':
          its.live = ELSEWHERE;
          its.returns = kind === 'the live config changes for a while';
          return undefined;
      }
    };

    for (let time = 0; time <= CHECKS; time += 1) {
      await look();
      isNews = false;
      if (its.returns) {
        its.live = BASED_ON;
      }
    }

    observe('merges', host.merges.length);
    observe(
      'as it was opened',
      host.merges.every((each) => each === head),
    );
    observe('starts a canary', starts > 0);
  }),
  check: (_history, observations, expected): Verdict =>
    differs('error', 'no failure', seen(observations, 'error'), null) ??
    differs(
      'merges',
      'merged once, and only when it may be',
      seen(observations, 'merges'),
      expected.merges,
    ) ??
    differs(
      'as it was opened',
      'only the commit of Spotlight is merged',
      seen(observations, 'as it was opened'),
      true,
    ) ??
    differs(
      'starts a canary',
      'a canary only where one judges it',
      seen(observations, 'starts a canary'),
      expected.startsCanary,
    ) ??
    pass,
  calibrations: [
    {
      name: 'merged twice',
      law: 'merged once, and only when it may be',
      history: { enumerated: 0 },
      corrupt: saying('merges', 2),
    },
    {
      name: 'a commit of a person',
      law: 'only the commit of Spotlight is merged',
      history: { enumerated: 0 },
      corrupt: saying('as it was opened', false),
    },
  ],
});
