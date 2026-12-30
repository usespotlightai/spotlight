import { randomUUID } from 'node:crypto';

import { OpenConfigPullRequests } from '@replays/application/services/open-config-pull-requests.service';
import { PickSearchCandidates } from '@replays/application/services/pick-search-candidates.service';
import { StationConfigs } from '@replays/application/services/station-configs.service';
import { Candidate } from '@replays/domain/aggregates/candidate.aggregate';
import { Search } from '@replays/domain/aggregates/search.aggregate';
import { SearchCandidatePicked } from '@replays/domain/events/search-candidate-picked.event';
import { AT, aSearch, later, NOW } from '@replays/domain/replays.fake-spec';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { CandidateName } from '@replays/domain/value-objects/candidate-name.vo';
import { Hypothesis } from '@replays/domain/value-objects/hypothesis.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import { PatternAim } from '@replays/domain/value-objects/pattern-aim.vo';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import { DrizzleCandidateRepository } from '@replays/infrastructure/persistence/drizzle/repositories/candidate.repository';
import { DrizzleConfigPullRequestRepository } from '@replays/infrastructure/persistence/drizzle/repositories/config-pull-request.repository';
import { DrizzleSearchRepository } from '@replays/infrastructure/persistence/drizzle/repositories/search.repository';
import { firstOf } from '@shared-kernel/domain/item-at';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { eq } from 'drizzle-orm';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

import { eventually } from './support/eventually';
import * as schema from './support/schema';
import {
  app,
  BUILD,
  CONFIG,
  DELIVERY,
  db,
  github,
  gitHubEmptied,
  handledBy,
  openSearchFlow,
  team,
  teamNotices,
  WITHIN,
} from './support/search-flow';
import { writtenMeanwhile } from './support/written-meanwhile';

openSearchFlow();

// One server of a test opens what is due.
let opening: () => Promise<void>;

// The clock of the app looks every two seconds too. It would be one more server, in the middle of what a test puts in order.
beforeAll(() => {
  const opener = app.get(OpenConfigPullRequests);

  opening = opener.processDue.bind(opener);
  opener.processDue = async () => {};
});

const TERSE = CandidateId.of('candidate_terse');

// Its pick says that it showed the pattern gone, which one that opened tells people.
const STALLS = PatternAim.of({
  code: '{"detector":"stall"}',
  shows: 'Runs stall',
  gate: 'yes',
  tasks: [TaskId.of('task_0')],
  runs: [],
});

// A search of the station that ended with its one candidate picked, before anybody heard of it.
const pickedSearch = async (
  over: {
    readonly aim?: PatternAim;
    readonly seed?: Pick<Search['seed'], 'candidateId' | 'fingerprint'>;
  } = {},
): Promise<Search> => {
  const run = RunId.of(randomUUID());
  const proposed = aSearch({ id: randomUUID() })
    .recordReplayEndState(
      ReplayId.of('replay_seed'),
      'finished',
      { spent: Money.of(1, 'USD'), unpriced: 0 },
      NOW,
      () => run,
      true,
    )
    .acceptProposal(
      run,
      {
        candidateId: TERSE,
        name: CandidateName.searched('terse'),
        replayId: ReplayId.of('replay_terse'),
      },
      null,
    );
  const picked = Search.rehydrate({
    id: proposed.id,
    station: {
      workspaceId: team.workspaceId,
      teamId: team.teamId,
      lineId: LineId.of(DELIVERY),
      stationId: StationId.of(BUILD),
    },
    setId: proposed.setId,
    agent: proposed.agent,
    budget: proposed.budget,
    objective: over.aim ? 'pattern' : proposed.objective,
    aim: over.aim ?? proposed.aim,
    gate: proposed.gate,
    split: proposed.split,
    calibrates: proposed.calibrates,
    seed: { ...proposed.seed, ...over.seed },
    iterations: proposed.iterations,
    stage: {
      kind: 'finished',
      endedAt: later(3),
      stopReason: 'iterations-spent',
      heldOut: [],
      dropped: [],
      pick: { outcome: 'picked', candidateId: TERSE },
    },
    asks: proposed.asks,
    trigger: proposed.trigger,
    startedAt: proposed.startedAt,
    judgeSpends: [],
    version: 0,
  });

  await app.get(DrizzleSearchRepository).add(picked);

  return picked;
};

const heard = (search: Search) =>
  app
    .get(PickSearchCandidates)
    .candidatePicked(
      new SearchCandidatePicked(search.id, team.workspaceId, TERSE),
    );

const pullRequestsOf = (search: Search) =>
  db
    .select()
    .from(schema.configPullRequest)
    .where(eq(schema.configPullRequest.searchId, search.id.value));

const pickOf = async (search: Search) =>
  (await app.get(DrizzleSearchRepository).find(search.id))?.pick?.outcome;

const STATION_OF_TEAM = {
  lineId: LineId.of(DELIVERY),
  stationId: StationId.of(BUILD),
};

// A pick that nothing stops: its candidate changes the prompt of the live config, which is what the file has.
const openablePick = async (
  over: { readonly aim?: PatternAim } = {},
): Promise<Search> => {
  const configs = app.get(StationConfigs);
  const { lineId, stationId } = STATION_OF_TEAM;
  const live = present(await configs.live(lineId, stationId));
  const validated = present(
    await configs.validate(lineId, stationId, {
      ...live.block.value,
      prompt: 'Build it, draining in order.',
    }),
  );

  if (!validated.ok) {
    throw new Error('the changed prompt is no valid config');
  }

  const made = {
    station: {
      workspaceId: team.workspaceId,
      teamId: team.teamId,
      ...STATION_OF_TEAM,
    },
    address: AT,
    at: NOW,
  };
  const seed = Candidate.live({
    ...made,
    id: CandidateId.of('candidate_live'),
    block: live.block,
    fingerprint: live.fingerprint,
    hashes: live.hashes,
    scoring: live.scoring,
  });
  const search = await pickedSearch({
    ...over,
    seed: {
      candidateId: seed.id,
      fingerprint: seed.fingerprint,
    },
  });
  const candidates = app.get(DrizzleCandidateRepository);

  await candidates.add(seed);
  await candidates.add(
    Candidate.fromSearch({
      ...made,
      id: TERSE,
      block: validated.block,
      fingerprint: validated.fingerprint,
      hashes: validated.hashes,
      scoring: validated.scoring,
      name: 'terse',
      changedFrom: validated.changedFrom,
      search: {
        searchId: search.id,
        iteration: 1,
        hypothesis: Hypothesis.of('Draining in order stops the stall.'),
        hiding: [],
      },
    }),
  );
  await heard(search);

  return search;
};

// As once the claim of the server that works on it is over.
const claimOver = () =>
  db.update(schema.configPullRequest).set({ dueAt: new Date(0) });

const anotherServerOpensIt = async (): Promise<void> => {
  await claimOver();
  await opening();
};

const onlyPullRequestOf = async (search: Search) => {
  const rows = await pullRequestsOf(search);

  expect(rows).toHaveLength(1);

  return present(firstOf(rows));
};

const HEARS_OF = {
  opened: 'replays.notice-config-pull-request-opened',
  settled: 'replays.pick-again-once-config-pull-request-settled',
} as const;

// Whether people are told that it opened, once whoever hears of it has done its work.
const isToldOpened = async (
  of: keyof typeof HEARS_OF,
  happens: () => Promise<unknown>,
): Promise<boolean> => {
  const told = async () =>
    (await teamNotices()).filter((each) =>
      each.headline.startsWith('Spotlight opened a config pull request'),
    ).length;
  const [before, heardBefore] = await Promise.all([
    told(),
    handledBy(HEARS_OF[of]),
  ]);

  await happens();
  await eventually(
    async () => ((await handledBy(HEARS_OF[of])) ?? 0) > (heardBefore ?? 0),
    WITHIN,
  );

  return (await told()) > before;
};

// The next one finds the station free.
afterEach(async () => {
  await db.delete(schema.configPullRequest);
  await db.delete(schema.replayCandidate);
  gitHubEmptied();
});

describe('the news of a pick that two servers work on', () => {
  it('asks for one pull request and keeps the pick while the other asks for it, but has yet to commit that', async () => {
    const search = await pickedSearch();

    await heard(search);

    const asked = await onlyPullRequestOf(search);

    await db.delete(schema.configPullRequest);
    await writtenMeanwhile(
      db,
      async (tx) => {
        await tx
          .update(schema.replaySearch)
          .set({ endedAt: later(3) })
          .where(eq(schema.replaySearch.id, search.id.value));
        await tx.insert(schema.configPullRequest).values(asked);
      },
      'select "id"%',
      () => heard(search),
    );

    expect(await pullRequestsOf(search)).toHaveLength(1);
    expect(await pickOf(search)).toBe('picked');
  });

  it('asks for none while the other takes the pick back, but has yet to commit that', async () => {
    const search = await pickedSearch();

    await writtenMeanwhile(
      db,
      (tx) =>
        tx
          .update(schema.replaySearch)
          .set({ pick: { outcome: 'declined', reason: 'pull-request-open' } })
          .where(eq(schema.replaySearch.id, search.id.value)),
      'select "id"%',
      () => heard(search),
    );

    expect(await pullRequestsOf(search)).toEqual([]);
    expect(await pickOf(search)).toBe('declined');
  });
});

describe('the pull request of a pick that two servers open', () => {
  it('leaves it to the server that took over before the first kept its commit, and moves no branch', async () => {
    const search = await openablePick();

    github.before.keep = anotherServerOpensIt;
    await opening();

    expect(await onlyPullRequestOf(search)).toMatchObject({
      state: 'opened',
      number: 1,
      lastCommit: 'commit_3',
      retries: 0,
    });
    expect([...github.heads.values()]).toEqual(['commit_3']);
    expect(github.commits).toHaveLength(1);
    expect(github.opened).toHaveLength(1);
  });

  it('opens no second one when another server took over once the branch moved, and a person closed what that one opened', async () => {
    const search = await openablePick();

    github.before.open = async () => {
      await anotherServerOpensIt();
      github.statuses.set(1, { state: 'closed', closedAt: later(5) });
    };
    await opening();

    expect(await onlyPullRequestOf(search)).toMatchObject({
      state: 'opened',
      number: 1,
      lastCommit: 'commit_3',
      retries: 0,
    });
    expect(github.opened).toHaveLength(1);
  });

  it.each([
    { state: 'merged', isTold: false },
    { state: 'closed', isTold: false },
    { state: 'open', isTold: true },
  ] as const)(
    'knows the one whose number was lost, $state meanwhile, and tells people that it opened only while it is open',
    async ({ state, isTold }) => {
      const search = await openablePick({ aim: STALLS });

      github.before.answer = async () => {
        await claimOver();
        throw new Error('the answer was lost');
      };
      await opening();

      expect(await onlyPullRequestOf(search)).toMatchObject({
        state: 'opening',
        number: null,
        lastCommit: 'commit_2',
      });

      if (state !== 'open') {
        github.statuses.set(1, { state, closedAt: later(5) });
      }
      await claimOver();

      expect(
        await isToldOpened(state === 'open' ? 'opened' : 'settled', opening),
      ).toBe(isTold);
      expect(await onlyPullRequestOf(search)).toMatchObject({
        state: state === 'open' ? 'opened' : state,
        number: 1,
        canaryRoute: null,
        stateAt: state === 'open' ? null : later(5),
      });
      expect(github.opened).toHaveLength(1);
    },
  );

  it.each([
    { holds: 'the commit that made it', head: 'commit_2', isOwn: true },
    { holds: 'another commit', head: 'commit_of_somebody', isOwn: false },
  ])(
    'knows the file that a merged one made, whose number was lost, only when it holds $holds',
    async ({ head, isOwn }) => {
      const search = await openablePick();

      // Terraform outside the folder may read the prompt file, so the change goes into a new one.
      github.files.set('elsewhere/main.tf', '');
      github.before.answer = async () => {
        await claimOver();
        throw new Error('the answer was lost');
      };
      await opening();

      const { madeFiles } = await onlyPullRequestOf(search);

      expect(madeFiles).toHaveLength(1);

      github.statuses.set(1, { state: 'merged', closedAt: later(5), head });
      await claimOver();
      await opening();

      expect(await onlyPullRequestOf(search)).toMatchObject({
        state: 'merged',
        madeFiles: isOwn ? madeFiles : null,
      });
      expect(
        await app
          .get(DrizzleConfigPullRequestRepository)
          .madeFilesAt(STATION_OF_TEAM.stationId, Repository.of(CONFIG)),
      ).toEqual(isOwn ? madeFiles : []);
    },
  );
});
