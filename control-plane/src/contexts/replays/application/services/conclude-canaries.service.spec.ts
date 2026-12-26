import type { CanaryNotice } from '@replays/application/ports/canary-notices.port';
import type { CanaryStationsPort } from '@replays/application/ports/canary-stations.port';
import { type ConfigRepositoryPort } from '@replays/application/ports/config-repository.port';
import {
  canaryOf,
  InMemoryCanaries,
  NEW_LIVE,
  OLD_LIVE,
  PROPOSED,
  readAs,
} from '@replays/application/services/canaries.fake-spec';
import { ConcludeCanaries } from '@replays/application/services/conclude-canaries.service';
import { FollowConfigPullRequests } from '@replays/application/services/follow-config-pull-requests.service';
import {
  InMemoryConfigPullRequests,
  TRANSACTION,
} from '@replays/application/services/replays.fake-spec';
import type { StartCanary } from '@replays/application/services/start-canary.service';
import type {
  LiveConfig,
  StationConfigs,
} from '@replays/application/services/station-configs.service';
import type { Candidate } from '@replays/domain/aggregates/candidate.aggregate';
import { ConfigPullRequest } from '@replays/domain/aggregates/config-pull-request.aggregate';
import type { Search } from '@replays/domain/aggregates/search.aggregate';
import { CanaryEnded } from '@replays/domain/events/canary-ended.event';
import { BY } from '@replays/domain/replays.fake-spec';
import type { CandidateRepository } from '@replays/domain/repositories/candidate.repository';
import type { SearchRepository } from '@replays/domain/repositories/search.repository';
import type { CanaryPass } from '@replays/domain/value-objects/canary-state';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { CandidateName } from '@replays/domain/value-objects/candidate-name.vo';
import { ConfigPullRequestReason } from '@replays/domain/value-objects/config-pull-request-reason.vo';
import { StationBlock } from '@replays/domain/value-objects/station-block.vo';
import type { StationFingerprint } from '@replays/domain/value-objects/station-fingerprint.vo';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-12-16T12:00:00Z');
const CLOCK = { now: () => NOW, sleep: async () => undefined };
const REPOSITORY = Repository.of('acme/platform');
const SEED = CandidateId.of('candidate_seed');
const PICKED = CandidateId.of('candidate_1');

const blockOf = (over: Readonly<Record<string, unknown>> = {}) =>
  StationBlock.of({
    key: 'build',
    name: 'Build',
    kind: 'work',
    prompt: 'Build it.',
    ...over,
  });

interface Live {
  readonly fingerprint: StationFingerprint;
  readonly block: StationBlock;
}

// Where the live config is once the canary passed. The pull request writes the prompt.
const LIVES = {
  unchanged: { fingerprint: OLD_LIVE, block: blockOf() },
  'another field changed': {
    fingerprint: NEW_LIVE,
    block: blockOf({ judge: { claims: ['A claim of the team.'] } }),
  },
  'the prompt changed': {
    fingerprint: NEW_LIVE,
    block: blockOf({ prompt: 'Build it, as the team says.' }),
  },
  'the new prompt is live': {
    fingerprint: NEW_LIVE,
    block: blockOf({
      prompt: 'Build it, tersely.',
      judge: { claims: ['A claim of the team.'] },
    }),
  },
  'the new config is live': {
    fingerprint: PROPOSED,
    block: blockOf({ prompt: 'Build it, tersely.' }),
  },
  'the station is gone': null,
} as const satisfies Readonly<Record<string, Live | null>>;

const PENDING =
  'The canary compared the new config with the live config from before that change. The change is in settings this pull request leaves alone, and merging keeps them. Merge it if the result still holds for you; close it if not.';
const WIDER =
  'Its quality guards were bounded within 0.05 of live, not the strict 0.05, so Spotlight does not merge it by itself.';
const REFUSED =
  'The canary passed, but Spotlight could not merge the config pull request';

const pullRequestOpened = (): ConfigPullRequest =>
  ConfigPullRequest.pick({
    id: canaryOf('one').pullRequestId,
    searchId: canaryOf('one').searchId,
    candidateId: PICKED,
    station: canaryOf('one').station,
    stationKey: 'build',
    candidateName: CandidateName.rehydrate('terse'),
    lineKey: 'delivery',
    source: { repository: REPOSITORY, path: 'teams/core/delivery.tf' },
    at: NOW,
    by: BY,
  }).open(
    {
      url: PullRequestUrl.of('https://github.com/acme/platform/pull/7'),
      number: 7,
      hostId: 707,
      repository: REPOSITORY,
      basedOn: OLD_LIVE,
      proposing: PROPOSED,
    },
    NOW,
  );

const gaveUpClosing = (opened: ConfigPullRequest): ConfigPullRequest =>
  opened.closeIfStale(null, NOW).closeFailed(
    ConfigPullRequestReason.of({
      code: 'github-error',
      message: 'GitHub refused.',
    }),
    NOW,
  );

const concluding = async (
  how: {
    onPass: CanaryPass;
    confidence: 'high' | 'medium';
    stops?: 'live-changed' | 'stopped-by-person';
  },
  over: {
    live?: (pullRequests: InMemoryConfigPullRequests) => Promise<Live | null>;
    known?: boolean;
    host?: 'open' | 'closed' | 'merged';
    head?: string;
    stored?: (opened: ConfigPullRequest) => ConfigPullRequest;
    statusOf?: ConfigRepositoryPort['statusOf'];
    merged?: ConfigRepositoryPort['merged'];
  } = {},
) => {
  const canaries = new InMemoryCanaries(
    canaryOf('one', {
      onPass: how.onPass,
      aim: how.confidence === 'medium' ? 'pattern' : 'no-worse',
    }),
  );
  const pullRequests = new InMemoryConfigPullRequests();
  const opened = pullRequestOpened();

  await pullRequests.add(over.stored?.(opened) ?? opened);
  await canaries.save(
    how.stops
      ? canaries.at('one').stop(how.stops, NOW)
      : readAs(canaries.at('one'), {
          kind: 'pass',
          confidence: how.confidence,
        }),
  );

  const event = canaries.events.find(
    (each): each is CanaryEnded => each instanceof CanaryEnded,
  );

  if (!event) {
    throw new Error('the canary did not end');
  }

  const notices: CanaryNotice[] = [];
  const merges: string[] = [];
  const concluded = new ConcludeCanaries(
    canaries,
    pullRequests,
    partial<CanaryStationsPort>({ close: async () => undefined }),
    partial<ConfigRepositoryPort>({
      statusOf:
        over.statusOf ??
        (async () => ({
          state: over.host ?? 'open',
          closedAt: null,
          head: over.head ?? 'commit_1',
        })),
      merged:
        over.merged ??
        (async (_workspace, _at, head) => {
          merges.push(head);
        }),
    }),
    {
      notify: async (notice) => {
        notices.push(notice);
      },
    },
    partial<StartCanary>({}),
    new FollowConfigPullRequests(
      pullRequests,
      partial<StationConfigs>({
        live: async () => {
          const live = await (over.live?.(pullRequests) ?? LIVES.unchanged);

          return live && partial<LiveConfig>(live);
        },
      }),
      partial<SearchRepository>({
        find: async () =>
          over.known === false
            ? null
            : partial<Search>({
                seed: partial<Search['seed']>({ candidateId: SEED }),
              }),
      }),
      partial<CandidateRepository>({
        findMany: async () => [
          partial<Candidate>({ id: SEED, block: blockOf() }),
          partial<Candidate>({
            id: PICKED,
            block: blockOf({ prompt: 'Build it, tersely.' }),
          }),
        ],
      }),
      TRANSACTION,
      CLOCK,
    ),
    TRANSACTION,
    CLOCK,
    partial<LoggerPort>({ warn: () => undefined }),
  ).ended(event);

  return { concluded, canaries, pullRequests, notices, merges };
};

const said = async (...asked: Parameters<typeof concluding>) => {
  const { concluded, canaries, pullRequests, notices, merges } =
    await concluding(...asked);

  await concluded;
  expect(notices).toHaveLength(1);
  // The comparison was honest, so the canary stays passed.
  expect(canaries.at('one').current).toBe('passed');

  return {
    headline: notices[0]?.headline,
    // After the runs settled and the spend, which every notice says.
    points: notices[0]?.points.slice(2),
    merges,
    pullRequest: [...pullRequests.stored.values()][0]?.current,
  };
};

const MERGE = { onPass: 'merge', confidence: 'high' } as const;
const SUGGEST = { onPass: 'suggest', confidence: 'high' } as const;
const MEDIUM = { onPass: 'merge', confidence: 'medium' } as const;
const MEDIUM_SUGGEST = { onPass: 'suggest', confidence: 'medium' } as const;

describe('ConcludeCanaries on a pass', () => {
  it.each([
    {
      name: 'merges',
      how: MERGE,
      headline:
        'The canary passed and Spotlight merged the config pull request',
      points: [],
      merges: ['commit_1'],
    },
    {
      name: 'suggests the merge',
      how: SUGGEST,
      headline: 'The canary passed: merge the config pull request',
      points: [],
      merges: [],
    },
    ...[MEDIUM, MEDIUM_SUGGEST].map((how) => ({
      name: `only suggests the merge at medium confidence, on ${how.onPass},`,
      how,
      headline:
        'The canary passed at medium confidence: the pattern went down, so consider merging the config pull request',
      points: [WIDER],
      merges: [],
    })),
  ])(
    '$name while the live config is still the one it was compared with',
    async ({ how, headline, points, merges }) => {
      expect(await said(how)).toEqual({
        headline,
        points,
        merges,
        pullRequest: 'opened',
      });
    },
  );

  const NOT_MERGED =
    "The canary passed, but the station's live config changed since, so Spotlight did not merge the config pull request: merge or close it";
  const DECIDE =
    "The canary passed, but the station's live config changed since: merge or close the config pull request";
  const CLOSES =
    "The canary passed, but the station's live config changed since, so Spotlight closes the config pull request";
  const RUNS_IT =
    'The canary passed, and the station already runs this change: close the config pull request';

  const WAYS = [
    { name: 'merge', how: MERGE, own: [] },
    { name: 'suggest', how: SUGGEST, own: [] },
    { name: 'merge, medium confidence', how: MEDIUM, own: [WIDER] },
    { name: 'suggest, medium confidence', how: MEDIUM_SUGGEST, own: [WIDER] },
  ];

  it.each(
    WAYS.flatMap(({ name, how, own }) => [
      {
        name,
        how,
        live: 'another field changed',
        known: true,
        headline: how === MERGE ? NOT_MERGED : DECIDE,
        points: [PENDING, ...own],
        pullRequest: 'opened',
      } as const,
      ...(['the prompt changed', 'the station is gone'] as const).map(
        (live) => ({
          name,
          how,
          live,
          known: true,
          headline: CLOSES,
          points: own,
          pullRequest: 'closing',
        }),
      ),
      {
        name,
        how,
        live: 'another field changed',
        // Its search is gone, so Spotlight cannot tell what it writes.
        known: false,
        headline: CLOSES,
        points: own,
        pullRequest: 'closing',
      } as const,
      ...(['the new prompt is live', 'the new config is live'] as const).map(
        (live) => ({
          name,
          how,
          live,
          known: true,
          headline: RUNS_IT,
          points: own,
          pullRequest: 'opened',
        }),
      ),
    ]),
  )(
    'on $name: $live, what the change writes known: $known (R11-P2-95)',
    async ({ how, live, known, headline, points, pullRequest }) => {
      expect(await said(how, { live: async () => LIVES[live], known })).toEqual(
        { headline, points, merges: [], pullRequest },
      );
    },
  );

  it.each(WAYS)(
    'on $name: says Spotlight closes a pull request it already closes for the same live change',
    async ({ how, own }) => {
      expect(
        await said(how, {
          live: async () => LIVES['the prompt changed'],
          stored: (opened) => opened.closeIfStale(null, NOW),
        }),
      ).toEqual({
        headline: CLOSES,
        points: own,
        merges: [],
        pullRequest: 'closing',
      });
    },
  );

  it('says nothing of the live config once GitHub has the pull request merged or closed', async () => {
    const live = async () => LIVES['the prompt changed'];

    expect(await said(MERGE, { live, host: 'merged' })).toMatchObject({
      headline:
        'The canary passed and Spotlight merged the config pull request',
      merges: [],
    });
    // GitHub has it closed before Spotlight heard of it, so nothing is left to merge.
    expect(await said(MERGE, { live, host: 'closed' })).toMatchObject({
      headline: 'The canary passed',
      merges: [],
    });
    expect(
      await said(MERGE, {
        live,
        host: 'closed',
        stored: (opened) => opened.recordHostClose({ merged: false, at: NOW }),
      }),
    ).toMatchObject({ headline: 'The canary passed', merges: [] });
  });

  it.each(WAYS)(
    'on $name: fails when the live config cannot be read, so the event is delivered again, and says and merges nothing',
    async ({ how }) => {
      const down = new Error('the database is down');
      const { concluded, notices, merges } = await concluding(how, {
        live: async () => {
          throw down;
        },
      });

      await expect(concluded).rejects.toBe(down);
      expect(notices).toEqual([]);
      expect(merges).toEqual([]);
    },
  );

  it.each(WAYS)(
    'on $name: says why Spotlight closed a pull request before the canary was concluded',
    async ({ how, own }) => {
      expect(
        await said(how, {
          live: async () => LIVES['the prompt changed'],
          stored: (opened) => opened.closeIfStale(null, NOW).closed(NOW, NOW),
        }),
      ).toEqual({
        headline:
          "The canary passed, but the station's live config changed since, so Spotlight closed the config pull request",
        points: own,
        merges: [],
        pullRequest: 'closed',
      });
    },
  );

  it.each(WAYS)(
    'on $name: asks to close a pull request that Spotlight could not close',
    async ({ how, own }) => {
      expect(
        await said(how, {
          live: async () => LIVES['the prompt changed'],
          stored: gaveUpClosing,
        }),
      ).toEqual({
        headline:
          "The canary passed, but the station's live config changed since, and Spotlight could not close the config pull request: close it",
        points: own,
        merges: [],
        pullRequest: 'closed',
      });
    },
  );

  it('advises no merge of a pull request that a person closed, also when GitHub cannot be reached', async () => {
    const { headline, points } = await said(MERGE, {
      stored: (opened) => opened.recordHostClose({ merged: false, at: NOW }),
      statusOf: async () => {
        throw new Error('GitHub is down');
      },
    });

    expect(headline).toBe('The canary passed');
    expect(points).toEqual([]);
  });

  it.each([
    {
      live: 'another field changed',
      headline: NOT_MERGED,
      points: [PENDING],
      pullRequest: 'opened',
    },
    {
      live: 'the prompt changed',
      headline: CLOSES,
      points: [],
      pullRequest: 'closing',
    },
    {
      live: 'the new prompt is live',
      headline: RUNS_IT,
      points: [],
      pullRequest: 'opened',
    },
  ] as const)(
    'advises no merge by hand and no new canary when GitHub cannot be reached and the live config changed: $live',
    async ({ live, ...expected }) => {
      expect(
        await said(MERGE, {
          live: async () => LIVES[live],
          statusOf: async () => {
            throw new Error('GitHub is down');
          },
        }),
      ).toEqual({ ...expected, merges: [] });
    },
  );

  // The first look sees a changed prompt, so the pull request looks stale; this happens before Spotlight closes it.
  const thenLive = (
    next: () => Live | null,
    happens: (
      pullRequests: InMemoryConfigPullRequests,
    ) => Promise<void> = async () => undefined,
  ) => {
    let looks = 0;

    return async (pullRequests: InMemoryConfigPullRequests) => {
      looks += 1;
      if (looks === 1) {
        await happens(pullRequests);
        return LIVES['the prompt changed'];
      }
      return next();
    };
  };

  it('merges after all when the live config changed back before Spotlight closed the pull request', async () => {
    expect(
      await said(MERGE, { live: thenLive(() => LIVES.unchanged) }),
    ).toEqual({
      headline:
        'The canary passed and Spotlight merged the config pull request',
      points: [],
      merges: ['commit_1'],
      pullRequest: 'opened',
    });
  });

  it('does not say that Spotlight closes a pull request that a person closed first', async () => {
    const live = thenLive(
      () => LIVES['the prompt changed'],
      async (pullRequests) => {
        for (const open of pullRequests.stored.values()) {
          await pullRequests.save(
            open.recordHostClose({ merged: false, at: NOW }),
          );
        }
      },
    );

    expect(await said(MERGE, { live })).toEqual({
      headline: 'The canary passed',
      points: [],
      merges: [],
      pullRequest: 'closed',
    });
  });

  it('fails, so the event is delivered again, when the live config changes at every look', async () => {
    let looks = 0;
    const { concluded, notices, merges } = await concluding(MERGE, {
      live: async () => {
        looks += 1;
        return looks % 2 === 1
          ? LIVES['the prompt changed']
          : LIVES['another field changed'];
      },
    });

    await expect(concluded).rejects.toThrow('changes too fast');
    expect(notices).toEqual([]);
    expect(merges).toEqual([]);
  });

  it('says the merge was refused when GitHub would not merge it', async () => {
    const { headline } = await said(MERGE, {
      merged: async () => {
        throw new Error('the head moved on');
      },
    });

    expect(headline).toBe(REFUSED);
  });

  it('says that it did not try to merge when GitHub does not say how the pull request stands', async () => {
    const { headline, merges } = await said(MERGE, {
      statusOf: async () => {
        throw new Error('GitHub is down');
      },
    });

    expect(headline).toBe(
      'The canary passed, but Spotlight could not ask GitHub, so it did not try to merge the config pull request: look there first',
    );
    expect(merges).toEqual([]);
  });

  const UNTESTED =
    'The canary passed, but its config pull request was merged with a commit the canary did not run';

  it.each([
    {
      name: 'was merged meanwhile as the canary ran it, or its answer was lost',
      found: { state: 'merged', head: 'commit_1' },
      headline:
        'The canary passed and Spotlight merged the config pull request',
    },
    {
      name: 'was merged meanwhile with a newer commit',
      found: { state: 'merged', head: 'commit_2' },
      headline: UNTESTED,
    },
    {
      name: 'was merged meanwhile with a commit GitHub does not name',
      found: { state: 'merged', head: null },
      headline: 'The canary passed',
    },
    {
      name: 'was closed meanwhile',
      found: { state: 'closed', head: 'commit_1' },
      headline: 'The canary passed',
    },
    {
      name: 'cannot be asked about either',
      found: null,
      headline:
        'The canary passed, but Spotlight could not tell whether GitHub merged the config pull request: look there first',
    },
  ] as const)(
    'does not say that it could not merge a pull request that $name',
    async ({ found, headline }) => {
      let tried = false;

      expect(
        (
          await said(MERGE, {
            statusOf: async () => {
              if (!tried) {
                return { state: 'open', closedAt: null, head: 'commit_1' };
              }
              if (!found) {
                throw new Error('GitHub is down');
              }

              return { ...found, closedAt: null };
            },
            merged: async () => {
              tried = true;
              throw new Error('Pull Request is not mergeable');
            },
          })
        ).headline,
      ).toBe(headline);
    },
  );

  it.each(WAYS)(
    'on $name: says that a pull request GitHub has merged already merged with a commit the canary did not run',
    async ({ how }) => {
      expect(
        (await said(how, { host: 'merged', head: 'commit_2' })).headline,
      ).toBe(UNTESTED);
    },
  );

  const NEWER =
    'The pull request has a newer commit that the canary did not run: merge it only if you trust that commit.';

  it.each([
    { name: 'on suggest', how: SUGGEST, points: [NEWER] },
    { name: 'at medium confidence', how: MEDIUM, points: [WIDER, NEWER] },
    {
      name: 'once another field of the live config changed',
      how: SUGGEST,
      live: LIVES['another field changed'],
      points: [PENDING, NEWER],
    },
  ])(
    'says that the canary did not run the newest commit, $name, where it leaves the merge to a person',
    async ({ how, live, points }) => {
      const over = live === undefined ? {} : { live: async () => live };

      expect((await said(how, { ...over, head: 'commit_2' })).points).toEqual(
        points,
      );
    },
  );

  it('advises the merge as before when GitHub does not say how the pull request stands', async () => {
    expect(
      await said(SUGGEST, {
        statusOf: async () => {
          throw new Error('GitHub is down');
        },
      }),
    ).toMatchObject({
      headline: 'The canary passed: merge the config pull request',
      points: [],
    });
  });

  it('advises no merge of a pull request that GitHub has merged or closed already', async () => {
    for (const host of ['merged', 'closed'] as const) {
      expect((await said(SUGGEST, { host })).headline).toBe(
        'The canary passed',
      );
    }
  });
});

describe('ConcludeCanaries on a stop', () => {
  const STOPPED = { ...MERGE, stops: 'live-changed' } as const;
  const BECAUSE =
    "The canary stopped because the station's live config changed";

  it.each([
    {
      live: 'another field changed',
      headline: `${BECAUSE}: merge or close the pull request`,
      pullRequest: 'opened',
    },
    {
      live: 'the prompt changed',
      headline: `${BECAUSE}, so Spotlight closes the pull request`,
      pullRequest: 'closing',
    },
    {
      live: 'the station is gone',
      headline: `${BECAUSE}, so Spotlight closes the pull request`,
      pullRequest: 'closing',
    },
    {
      live: 'the new prompt is live',
      headline:
        'The canary stopped because the station already runs this change: close the pull request',
      pullRequest: 'opened',
    },
    {
      live: 'the new config is live',
      headline:
        'The canary stopped because the station already runs this change: close the pull request',
      pullRequest: 'opened',
    },
    {
      live: 'unchanged',
      headline: `${BECAUSE}, and it has changed back since: the pull request is yours to merge or close`,
      pullRequest: 'opened',
    },
  ] as const)(
    'says what is left to do: $live',
    async ({ live, headline, pullRequest }) => {
      const { concluded, notices, merges, pullRequests } = await concluding(
        STOPPED,
        { live: async () => LIVES[live] },
      );

      await concluded;
      expect(notices.map((each) => each.headline)).toEqual([headline]);
      expect(merges).toEqual([]);
      expect([...pullRequests.stored.values()][0]?.current).toBe(pullRequest);
    },
  );

  it.each([
    {
      name: 'says so when Spotlight closes the pull request already',
      stored: (opened: ConfigPullRequest) => opened.closeIfStale(null, NOW),
      headlines: [`${BECAUSE}, so Spotlight closes the pull request`],
    },
    {
      name: 'says so when Spotlight closed the pull request already',
      stored: (opened: ConfigPullRequest) =>
        opened.closeIfStale(null, NOW).closed(NOW, NOW),
      headlines: [`${BECAUSE}, so Spotlight closed the pull request`],
    },
    {
      name: 'asks to close the pull request when Spotlight could not',
      stored: gaveUpClosing,
      headlines: [
        `${BECAUSE}, and Spotlight could not close the pull request: close it`,
      ],
    },
    {
      name: 'says nothing once a person closed the pull request',
      stored: (opened: ConfigPullRequest) =>
        opened.recordHostClose({ merged: false, at: NOW }),
      headlines: [],
    },
  ])('$name', async ({ stored, headlines }) => {
    const { concluded, notices } = await concluding(STOPPED, {
      live: async () => LIVES['the prompt changed'],
      stored,
    });

    await concluded;
    expect(notices.map((each) => each.headline)).toEqual(headlines);
  });

  it('says nothing when a person stopped it', async () => {
    const { concluded, notices } = await concluding(
      { ...MERGE, stops: 'stopped-by-person' },
      { live: async () => LIVES['the prompt changed'] },
    );

    await concluded;
    expect(notices).toEqual([]);
  });
});

describe('ConcludeCanaries once its pull request ended', () => {
  const ONE = canaryOf('one').pullRequestId;
  const STARTED = canaryOf('one').startedAt;
  const BEFORE = new Date(STARTED.getTime() - 60_000);
  const AFTER = new Date(STARTED.getTime() + 60_000);
  const closed = (opened: ConfigPullRequest) =>
    opened.recordHostClose({ merged: false, at: NOW });
  const reopened = (opened: ConfigPullRequest) =>
    closed(opened).reopened(new Date(NOW.getTime() + 60_000));

  const concluding = async (
    stored: ((opened: ConfigPullRequest) => ConfigPullRequest) | null,
  ) => {
    const canaries = new InMemoryCanaries(canaryOf('one'), canaryOf('two'));
    const pullRequests = new InMemoryConfigPullRequests();

    if (stored) {
      await pullRequests.add(stored(pullRequestOpened()));
    }

    return {
      canaries,
      pullRequests,
      service: new ConcludeCanaries(
        canaries,
        pullRequests,
        partial<CanaryStationsPort>({}),
        partial<ConfigRepositoryPort>({}),
        { notify: async () => undefined },
        partial<StartCanary>({}),
        partial<FollowConfigPullRequests>({}),
        TRANSACTION,
        CLOCK,
        partial<LoggerPort>({}),
      ),
    };
  };

  it.each([
    { name: 'a person closed', stored: closed },
    {
      name: 'Spotlight closes',
      stored: (opened: ConfigPullRequest) => opened.closeIfStale(null, NOW),
    },
    { name: 'is gone', stored: null },
  ])(
    'stops the canary of a pull request that $name, and no other',
    async ({ stored }) => {
      const { service, canaries } = await concluding(stored);

      await service.pullRequestClosed(ONE, BEFORE);

      expect(canaries.endings()).toEqual({
        one: 'pull-request-closed',
        two: 'running',
      });
    },
  );

  it('stops the canary of a merged pull request, whatever Spotlight has stored of it, and no other', async () => {
    const { service, canaries } = await concluding((opened) => opened);

    await service.pullRequestMerged(ONE);

    expect(canaries.endings()).toEqual({
      one: 'pull-request-merged',
      two: 'running',
    });
  });

  it('keeps only a canary started after the close when it hears of it once the pull request is open again', async () => {
    const older = await concluding(reopened);
    const newer = await concluding(reopened);

    await older.service.pullRequestClosed(ONE, AFTER);
    await newer.service.pullRequestClosed(ONE, BEFORE);

    expect(older.canaries.endings().one).toBe('pull-request-closed');
    expect(newer.canaries.endings().one).toBe('running');
  });

  it('keeps a canary started after the close when the pull request opens again while its canaries are read', async () => {
    const { service, canaries, pullRequests } = await concluding(closed);
    const ofPullRequest = canaries.ofPullRequest.bind(canaries);

    canaries.ofPullRequest = async (id) => {
      const found = await ofPullRequest(id);

      for (const [key, each] of pullRequests.stored) {
        pullRequests.stored.set(
          key,
          each.reopened(new Date(NOW.getTime() + 60_000)),
        );
      }

      return found;
    };

    await service.pullRequestClosed(ONE, BEFORE);

    expect(canaries.endings().one).toBe('running');
  });
});
