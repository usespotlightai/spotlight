import type { StationSearchAsk } from '@replays/application/ports/station-search-requests.port';
import type { StationChangeTests } from '@replays/application/services/station-change-tests.service';
import { StationSearchRequests } from '@replays/application/services/station-search-requests.service';
import type { Candidate } from '@replays/domain/aggregates/candidate.aggregate';
import { ConfigPullRequest } from '@replays/domain/aggregates/config-pull-request.aggregate';
import type { Search } from '@replays/domain/aggregates/search.aggregate';
import { BY, later, NOW, STATION } from '@replays/domain/replays.fake-spec';
import type { CanaryRepository } from '@replays/domain/repositories/canary.repository';
import type { CandidateRepository } from '@replays/domain/repositories/candidate.repository';
import type { ConfigPullRequestRepository } from '@replays/domain/repositories/config-pull-request.repository';
import type { SearchRepository } from '@replays/domain/repositories/search.repository';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { CandidateName } from '@replays/domain/value-objects/candidate-name.vo';
import { CeilingRaise } from '@replays/domain/value-objects/ceiling-raise.vo';
import { ConfigPullRequestId } from '@replays/domain/value-objects/config-pull-request-id.vo';
import { ConfigPullRequestReason } from '@replays/domain/value-objects/config-pull-request-reason.vo';
import { Hypothesis } from '@replays/domain/value-objects/hypothesis.vo';
import { JudgeProposalId } from '@replays/domain/value-objects/judge-proposal-id.vo';
import { Money } from '@replays/domain/value-objects/money.vo';
import { PatternAim } from '@replays/domain/value-objects/pattern-aim.vo';
import { SearchAsk } from '@replays/domain/value-objects/search-ask.vo';
import { SearchId } from '@replays/domain/value-objects/search-id.vo';
import type { SearchPick } from '@replays/domain/value-objects/search-pick';
import type { SearchProposal } from '@replays/domain/value-objects/search-proposal.vo';
import { SearchRequest } from '@replays/domain/value-objects/search-request.vo';
import type { SearchStopReason } from '@replays/domain/value-objects/search-stop-reason';
import { StationChanges } from '@replays/domain/value-objects/station-changes.vo';
import { StationFingerprint } from '@replays/domain/value-objects/station-fingerprint.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { present } from '@shared-kernel/domain/present.fake-spec';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const NAME = 'pattern-dd14b3fe';

const ASK: StationSearchAsk = {
  workspaceId: 'ws_1',
  stationId: 'station_1',
  name: NAME,
};

const requestNamed = (name: string) =>
  SearchRequest.of({
    candidateId: CandidateId.of(`cand_${name}`),
    name: CandidateName.searched(name),
    requestedBy: UserId.of('user_1'),
  });

interface Shape {
  readonly startedAt?: Date;
  readonly workspaceId?: string;
  readonly isActive?: boolean;
  readonly awaitsPick?: boolean;
  readonly waitsForPullRequest?: boolean;
  readonly endedAt?: Date;
  readonly pick?: SearchPick | null;
  readonly stopReason?: SearchStopReason | null;
  readonly asked?: readonly string[];
  readonly dropped?: boolean;
  readonly asking?: {
    readonly briefed: boolean;
    readonly unwritable?: string;
  };
  readonly aim?: PatternAim | null;
  readonly proposals?: readonly SearchProposal[];
}

const aSearch = (shape: Shape): Search => {
  const requests = (shape.asked ?? (shape.asking ? [] : [NAME])).map(
    requestNamed,
  );

  return partial<Search>({
    startedAt: shape.startedAt ?? new Date('2026-11-30T01:00:00.000Z'),
    workspaceId: WorkspaceId.of(shape.workspaceId ?? 'ws_1'),
    isActive: shape.isActive ?? false,
    awaitsPick: shape.awaitsPick ?? false,
    waitsForPullRequest: shape.waitsForPullRequest ?? false,
    gateStoppedFor: null,
    endedAt: shape.endedAt ?? null,
    pick: shape.pick ?? null,
    stopReason: shape.stopReason ?? null,
    requested: requests,
    dropped: shape.dropped ? requests : [],
    asks: shape.asking
      ? [
          SearchAsk.of({
            id: CandidateId.of(`ask_${NAME}`),
            name: CandidateName.searched(NAME),
            hypothesis: Hypothesis.of('The agents skip the CHANGELOG.'),
            requestedBy: UserId.of('user_1'),
            from: 2,
          }),
        ]
      : [],
    aim: shape.aim ?? null,
    id: SearchId.of('search_1'),
    proposals: shape.proposals ?? [],
    briefed: () => shape.asking?.briefed ?? false,
    agentProposedFor: () => false,
    unwritableFor: () => shape.asking?.unwritable ?? null,
  });
};

const progressOf = (
  searches: readonly Search[],
  pullRequest: ConfigPullRequest | null = null,
  candidates: readonly Candidate[] = [],
  openAtStation: ConfigPullRequest | null = null,
) =>
  new StationSearchRequests(
    partial<StationChangeTests>({}),
    partial<SearchRepository>({ ofStation: async () => searches }),
    partial<ConfigPullRequestRepository>({
      forCandidate: async () => pullRequest,
      openOfStation: async () => openAtStation,
    }),
    partial<CanaryRepository>({ ofPullRequest: async () => [] }),
    partial<CandidateRepository>({
      find: async (id) => candidates.find((each) => each.id.equals(id)) ?? null,
    }),
    partial<ClockPort>({}),
    partial<TransactionPort>({}),
  ).progress(ASK);

describe('where a station search request is', () => {
  it('is searching while the search runs or still picks', async () => {
    expect(await progressOf([aSearch({ isActive: true })])).toEqual({
      state: 'searching',
    });
    expect(await progressOf([aSearch({ awaitsPick: true })])).toEqual({
      state: 'searching',
    });
  });

  describe('once the search picked a candidate (B2)', () => {
    const picked = [
      aSearch({
        pick: { outcome: 'picked', candidateId: CandidateId.of('cand_x') },
        stopReason: 'iterations-spent',
      }),
    ];
    const URL = 'https://github.com/acme/config/pull/7';
    const pullRequest = (source = true) =>
      ConfigPullRequest.pick({
        id: ConfigPullRequestId.of('pr_1'),
        searchId: SearchId.of('search_1'),
        candidateId: CandidateId.of('cand_x'),
        station: STATION,
        stationKey: 'build',
        candidateName: CandidateName.rehydrate('terse'),
        lineKey: 'delivery',
        source: source
          ? {
              repository: Repository.of('acme/config'),
              path: 'teams/core/delivery.tf',
            }
          : null,
        at: NOW,
        by: BY,
      });
    const opened = () =>
      pullRequest().open(
        {
          url: PullRequestUrl.of(URL),
          number: 7,
          hostId: 707,
          repository: Repository.of('acme/config'),
          basedOn: StationFingerprint.of('d'.repeat(64)),
          proposing: StationFingerprint.of('e'.repeat(64)),
        },
        later(5),
      );

    it('proposed a change whose pull request is open until it merges, also before Spotlight opened it', async () => {
      for (const each of [null, pullRequest(), opened()]) {
        expect(await progressOf(picked, each)).toEqual({
          state: 'proposed',
          pullRequest: {
            state: 'open',
            url: each?.url?.value ?? null,
            canary: null,
          },
        });
      }
    });

    it('says in one short sentence that its pick waits for the file in the repository, rather than ending (DOP-15)', async () => {
      const blocked = pullRequest().blocked(
        ConfigPullRequestReason.of({
          code: 'base-changed',
          message: '`prompt` changed in the repository.',
        }),
        later(5),
      );

      expect(await progressOf(picked, blocked)).toEqual({
        state: 'proposed',
        pullRequest: {
          state: 'blocked',
          url: null,
          reason: "The fix waits for the station's file in the repository.",
          since: later(5),
          canary: null,
        },
      });
    });

    it('keeps a proven fix that waits for another config pull request with its search, naming that one, rather than ending (R11-P1-104)', async () => {
      const waiting = [
        aSearch({
          pick: { outcome: 'declined', reason: 'pull-request-open' },
          waitsForPullRequest: true,
          endedAt: later(3),
          stopReason: 'iterations-spent',
        }),
      ];
      const blocked = (reason: string) => ({
        state: 'proposed',
        pullRequest: {
          state: 'blocked',
          url: null,
          reason,
          since: later(3),
          canary: null,
        },
      });

      expect(await progressOf(waiting, null, [], opened())).toEqual(
        blocked(
          'A proven fix waits for config pull request #7 to merge or close.',
        ),
      );
      expect(await progressOf(waiting, null, [], pullRequest())).toEqual(
        blocked(
          "A proven fix waits for the station's open config pull request to merge or close.",
        ),
      );
    });

    it('names the merged pull request that proposed the live config, when the station took it, its search’s asks, and every merged search’s asks (R11-P2-82, R11-P1-102)', async () => {
      const proposing = StationFingerprint.of('e'.repeat(64));
      const agent = StationFingerprint.of('a'.repeat(64));
      const applied = opened()
        .recordHostClose({ merged: true, at: later(9) })
        .liveSeen({ fingerprint: proposing, status: null }, later(10));
      const liveOf = (live: StationFingerprint | null) =>
        new StationSearchRequests(
          partial<StationChangeTests>({
            liveFingerprints: async () =>
              live && { fingerprint: live, agentFingerprint: agent },
          }),
          partial<SearchRepository>({
            find: async () =>
              partial<Search>({
                asks: [
                  SearchAsk.of({
                    id: CandidateId.of('cand_x'),
                    name: CandidateName.rehydrate(NAME),
                    hypothesis: Hypothesis.of('Add the CHANGELOG line.'),
                    requestedBy: null,
                    from: 1,
                  }),
                ],
              }),
          }),
          partial<ConfigPullRequestRepository>({
            mergedAt: async () => [applied],
          }),
          partial<CanaryRepository>({}),
          partial<CandidateRepository>({}),
          { now: () => later(11), sleep: async () => {} },
          partial<TransactionPort>({}),
        ).liveConfig({ lineId: 'line_1', stationId: 'station_build' });

      expect(await liveOf(proposing)).toEqual({
        fingerprint: 'e'.repeat(64),
        agentFingerprint: 'a'.repeat(64),
        pullRequest: {
          url: URL,
          searchId: 'search_1',
          appliedAt: later(10),
          asks: [NAME],
        },
        searchedFor: [NAME],
      });
      // A later change, such as a person's, keeps the asks of the searches merged before it.
      expect(await liveOf(StationFingerprint.of('f'.repeat(64)))).toEqual({
        fingerprint: 'f'.repeat(64),
        agentFingerprint: 'a'.repeat(64),
        pullRequest: null,
        searchedFor: [NAME],
      });
      expect(await liveOf(null)).toBeNull();
    });

    it('credits the live run config to the search’s pull request past a judge’s or a ceiling’s merged after it (R11-P1-102)', async () => {
      const agent = StationFingerprint.of('a'.repeat(64));
      const searched = StationFingerprint.of('e'.repeat(64));
      const judged = StationFingerprint.of('f'.repeat(64));
      const applied = opened()
        .recordHostClose({ merged: true, at: later(9) })
        .liveSeen({ fingerprint: searched, status: null }, later(10));
      const source = {
        repository: Repository.of('acme/config'),
        path: 'teams/core/delivery.tf',
      };
      const after = (
        proposed: ConfigPullRequest,
        number: number,
        proposing: StationFingerprint,
      ) =>
        proposed
          .open(
            {
              url: PullRequestUrl.of(
                `https://github.com/acme/config/pull/${number}`,
              ),
              number,
              hostId: number,
              repository: Repository.of('acme/config'),
              basedOn: searched,
              proposing,
            },
            later(11),
          )
          .recordHostClose({ merged: true, at: later(12) });
      // #982 on e34ae970: a ceiling raise that proposes the config it was based on.
      const ceiling = after(
        ConfigPullRequest.proposeCeiling({
          id: ConfigPullRequestId.of('pr_ceiling'),
          raise: present(
            CeilingRaise.of({
              ceiling: 'replay_check',
              onStation: false,
              written: Money.of(4, 'USD'),
              needed: Money.of(5.5, 'USD'),
            }),
          ),
          station: STATION,
          stationKey: 'build',
          lineKey: 'delivery',
          source,
          at: later(11),
          by: BY,
        }),
        982,
        searched,
      );
      // #972 on dd6de5aa: a judge's change, which only the full config shows.
      const judge = after(
        ConfigPullRequest.proposeJudge({
          id: ConfigPullRequestId.of('pr_judge'),
          proposalId: JudgeProposalId.of('proposal_1'),
          station: STATION,
          stationKey: 'build',
          lineKey: 'delivery',
          source,
          at: later(11),
          by: BY,
        }),
        972,
        judged,
      );
      const liveOf = (live: StationFingerprint, merged: ConfigPullRequest[]) =>
        new StationSearchRequests(
          partial<StationChangeTests>({
            liveFingerprints: async () => ({
              fingerprint: live,
              agentFingerprint: agent,
            }),
          }),
          partial<SearchRepository>({
            find: async () =>
              partial<Search>({
                asks: [
                  SearchAsk.of({
                    id: CandidateId.of('cand_x'),
                    name: CandidateName.rehydrate(NAME),
                    hypothesis: Hypothesis.of('Call Bash.'),
                    requestedBy: null,
                    from: 1,
                  }),
                ],
              }),
          }),
          partial<ConfigPullRequestRepository>({
            mergedAt: async () => merged,
          }),
          partial<CanaryRepository>({}),
          partial<CandidateRepository>({}),
          { now: () => later(13), sleep: async () => {} },
          partial<TransactionPort>({}),
        ).liveConfig({ lineId: 'line_1', stationId: 'station_build' });
      const bySearch = {
        url: URL,
        searchId: 'search_1',
        appliedAt: later(10),
        asks: [NAME],
      };

      expect(ceiling.changesRunConfig).toBe(false);
      expect(judge.changesRunConfig).toBe(false);
      expect(applied.changesRunConfig).toBe(true);
      expect((await liveOf(searched, [applied, ceiling]))?.pullRequest).toEqual(
        bySearch,
      );
      expect((await liveOf(judged, [applied, judge]))?.pullRequest).toEqual(
        bySearch,
      );
      // With no pull request behind it, the judge's is the newest Spotlight knows.
      expect((await liveOf(judged, [judge]))?.pullRequest).toMatchObject({
        url: 'https://github.com/acme/config/pull/972',
        searchId: null,
        asks: [],
      });
    });

    it('names where and when its pull request merged, and how it was undone', async () => {
      const merged = opened().recordHostClose({ merged: true, at: later(9) });
      const revert = {
        at: later(12),
        by: PullRequestUrl.of('https://github.com/acme/config/pull/8'),
        reason: 'It broke builds',
      };

      expect(await progressOf(picked, merged)).toEqual({
        state: 'proposed',
        pullRequest: {
          state: 'merged',
          url: URL,
          repository: 'acme/config',
          path: 'teams/core/delivery.tf',
          mergedAt: later(9),
          basedOn: 'd'.repeat(64),
          proposing: 'e'.repeat(64),
          appliedAt: null,
          revert: null,
          canary: null,
        },
      });
      expect(await progressOf(picked, merged.reverted(revert))).toMatchObject({
        pullRequest: {
          state: 'merged',
          revert: {
            at: later(12),
            by: 'https://github.com/acme/config/pull/8',
            reason: 'It broke builds',
          },
        },
      });
    });

    it('says why its pull request closed without a merge, or never opened', async () => {
      const closed = opened().recordHostClose({ merged: false, at: later(9) });
      const stale = opened()
        .closeIfStale(
          {
            fingerprint: StationFingerprint.of('c'.repeat(64)),
            status: null,
          },
          later(9),
        )
        .closed(later(10), later(10));

      expect(await progressOf(picked, closed)).toEqual({
        state: 'proposed',
        pullRequest: {
          state: 'closed',
          url: URL,
          reason: `A person closed the config pull request ${URL} without merging it.`,
          canary: null,
        },
      });
      expect(await progressOf(picked, stale)).toMatchObject({
        pullRequest: {
          state: 'closed',
          reason: `The config of the station changed while the config pull request ${URL} was open, so Spotlight closed it.`,
        },
      });
      expect(
        await progressOf(
          picked,
          opened().closeAfterCanary(later(9)).closed(later(10), later(10)),
        ),
      ).toMatchObject({
        pullRequest: {
          state: 'closed',
          reason: `The canary of the config pull request ${URL} did worse than the live config on the station's own tasks, so Spotlight closed it.`,
        },
      });
      expect(await progressOf(picked, pullRequest(false))).toMatchObject({
        pullRequest: {
          state: 'closed',
          url: null,
          reason: expect.stringMatching(
            /^Spotlight could not open the config pull request: Line delivery has no Terraform source/,
          ) as unknown,
        },
      });
    });
  });

  it('ended, and says why, when the search reached its ceiling before it replayed the asked candidate', async () => {
    expect(
      await progressOf([
        aSearch({
          pick: { outcome: 'declined', reason: 'no-candidate' },
          stopReason: 'ceiling-reached',
          dropped: true,
        }),
      ]),
    ).toEqual({
      state: 'ended',
      comparedOn: null,
      reason:
        'Spotlight did not replay the candidate: the search reached its ceiling first.',
      waitsFor: 'team',
      handOver: null,
    });
  });

  it('ended with the reason the search picked none, or stopped short', async () => {
    expect(
      await progressOf([
        aSearch({
          pick: { outcome: 'declined', reason: 'no-held-out-gain' },
          stopReason: 'iterations-spent',
        }),
      ]),
    ).toEqual({
      state: 'ended',
      comparedOn: null,
      reason:
        'No candidate did better than the live config on the held-out tasks.',
      waitsFor: 'team',
      handOver: null,
    });
    expect(await progressOf([aSearch({ stopReason: 'seed-failed' })])).toEqual({
      state: 'ended',
      comparedOn: null,
      reason:
        'The replay of the live config failed. That is no verdict on what it was asked to fix, so Spotlight asks for another search after a day.',
      waitsFor: 'retry',
      handOver: null,
    });
    expect(
      await progressOf([aSearch({ stopReason: 'station-gone' })]),
    ).toMatchObject({ waitsFor: 'team' });
  });

  it('hands the best candidate a pick left to a person over to the team, with what it changes and why (R11-P3-25)', async () => {
    const left = CandidateId.of('cand_left');
    const removed = {
      part: 'tool',
      name: 'checks',
      kind: 'removed' as const,
      was: null,
      now: null,
    };
    const ended = await progressOf(
      [
        aSearch({
          pick: {
            outcome: 'declined',
            reason: 'needs-a-person',
            leftToAPerson: left,
          },
          proposals: [
            partial<SearchProposal>({
              candidateId: left,
              name: CandidateName.searched('no-checks-tool'),
            }),
          ],
        }),
      ],
      null,
      [
        partial<Candidate>({
          id: left,
          changedFrom: StationChanges.of(
            StationFingerprint.of('a'.repeat(64)),
            [removed],
          ),
        }),
      ],
    );

    expect(ended).toMatchObject({
      state: 'ended',
      waitsFor: 'team',
      handOver: {
        searchId: 'search_1',
        candidate: 'no-checks-tool',
        evidence:
          'Its best candidate, no-checks-tool, passed every other check but may hide the failure.',
        changes: [removed],
      },
    });
    expect(
      await progressOf([
        aSearch({ pick: { outcome: 'declined', reason: 'needs-a-person' } }),
      ]),
    ).toMatchObject({ state: 'ended', handOver: null });
  });

  it('sends a pattern on to a canary, with what the seed’s replays showed, when replay cannot prove a fix for it', async () => {
    const aim = PatternAim.of({
      code: 'code',
      shows: 'The run calls bash, and the call fails',
      gate: 'yes',
      tasks: [TaskId.of('task_1'), TaskId.of('task_2')],
      runs: [],
    }).reproducedAs({
      tasks: 2,
      shown: 1,
      scored: 4,
      otherShown: 2,
      otherScored: 40,
    });

    expect(
      await progressOf([aSearch({ stopReason: 'not-replay-provable', aim })]),
    ).toEqual({
      state: 'ended',
      comparedOn: 'code',
      reason:
        'A replay cannot prove a fix for this pattern. The live config’s replays showed the pattern in 1 of 4 replays of 2 of its tasks, and in 2 of 40 replays of the other tasks. It showed in fewer than half the replays of its own tasks, so it does not recur on them, and a replay cannot tell a fix from chance. It waits for a canary on live tasks.',
      waitsFor: 'canary',
      handOver: null,
    });
  });

  it('asks again later for a pattern whose seed replays of its tasks could not be scored, or whose search a person stopped (DOP-10, DOP-11)', async () => {
    const aim = PatternAim.of({
      code: 'code',
      shows: 'The run calls bash, and the call fails',
      gate: 'yes',
      tasks: [TaskId.of('task_1')],
      runs: [],
    }).reproducedAs({
      tasks: 0,
      shown: 0,
      scored: 0,
      otherShown: 0,
      otherScored: 12,
    });

    expect(
      await progressOf([aSearch({ stopReason: 'pattern-unmeasured', aim })]),
    ).toEqual({
      state: 'ended',
      comparedOn: 'code',
      reason:
        'The search could not tell whether a replay can prove a fix for this pattern. No replay of the live config on the pattern’s tasks could be scored on its signal; it scored 12 replays of other tasks. Spotlight asks for another search after a day.',
      waitsFor: 'retry',
      handOver: null,
    });
    expect(
      await progressOf([aSearch({ stopReason: 'requested', aim })]),
    ).toMatchObject({ state: 'ended', waitsFor: 'retry' });
  });

  it('says an ask ended without a change because the agent proposed nothing for it, or never took it up', async () => {
    const declined = {
      pick: { outcome: 'declined', reason: 'no-candidate' },
      stopReason: 'ceiling-reached',
    } as const;

    expect(
      await progressOf([aSearch({ ...declined, asking: { briefed: true } })]),
    ).toEqual({
      state: 'ended',
      comparedOn: null,
      reason:
        'The search agent proposed no change to the config after it was asked, so Spotlight replayed nothing for it.',
      waitsFor: 'team',
      handOver: null,
    });
    expect(
      await progressOf([
        aSearch({
          ...declined,
          asking: {
            briefed: true,
            unwritable:
              '`prompt` has a comment that this edit would remove. Edit it manually in the Terraform source.',
          },
        }),
      ]),
    ).toEqual({
      state: 'ended',
      comparedOn: null,
      reason:
        "Spotlight can't write what the search agent proposed into the station's file, so it replayed nothing for it. `prompt` has a comment that this edit would remove. Edit it manually in the Terraform source.",
      waitsFor: 'team',
      handOver: null,
    });
    expect(
      await progressOf([aSearch({ ...declined, asking: { briefed: false } })]),
    ).toEqual({
      state: 'ended',
      comparedOn: null,
      reason:
        'The search agent never took it up: the search reached its ceiling first.',
      waitsFor: 'team',
      handOver: null,
    });
  });

  it('reads the newest search of the workspace that took the asked candidate, and is gone when none did', async () => {
    expect(
      await progressOf([
        aSearch({ stopReason: 'seed-failed' }),
        aSearch({
          isActive: true,
          startedAt: new Date('2026-12-01T01:00:00.000Z'),
        }),
        aSearch({
          stopReason: 'turned-off',
          startedAt: new Date('2026-12-02T01:00:00.000Z'),
          asked: ['pattern-other'],
        }),
        aSearch({
          stopReason: 'turned-off',
          startedAt: new Date('2026-12-02T01:00:00.000Z'),
          workspaceId: 'ws_2',
        }),
      ]),
    ).toEqual({ state: 'searching' });
    expect(await progressOf([aSearch({ asked: ['pattern-other'] })])).toEqual({
      state: 'gone',
    });
  });
});

describe('withdrawing station search requests', () => {
  const withdrawing = (active: Search | null) => {
    const saved: Search[] = [];
    const requests = new StationSearchRequests(
      partial<StationChangeTests>({}),
      partial<SearchRepository>({
        runningReplays: async () => (active ? [active] : []),
        locked: async () => active,
        save: async (search) => {
          saved.push(search);
        },
      }),
      partial<ConfigPullRequestRepository>({}),
      partial<CanaryRepository>({}),
      partial<CandidateRepository>({}),
      {
        now: () => new Date('2026-12-03T05:00:00.000Z'),
        sleep: async () => {},
      },
      { inTransaction: (work) => work() },
    );

    return { requests, saved };
  };

  const withdrawal = (workspaceId = 'ws_1') => ({
    workspaceId,
    stationId: 'station_1',
    names: [NAME],
  });

  it('saves the search its withdrawn requests stop (R8-22)', async () => {
    const stopped = aSearch({ isActive: false });
    const active = partial<Search>({
      ...aSearch({ isActive: true }),
      workspaceId: WorkspaceId.of('ws_1'),
      withdrawn: () => stopped,
    });
    const { requests, saved } = withdrawing(active);

    await requests.withdraw(withdrawal());

    expect(saved).toEqual([stopped]);
  });

  it('leaves a search that goes on, or one of another workspace', async () => {
    const active: Search = partial<Search>({
      workspaceId: WorkspaceId.of('ws_1'),
      withdrawn: () => active,
    });
    const { requests, saved } = withdrawing(active);

    await requests.withdraw(withdrawal());
    await requests.withdraw(withdrawal('ws_2'));
    await withdrawing(null).requests.withdraw(withdrawal());

    expect(saved).toEqual([]);
  });
});

describe('a refused station search request (R11-P3-27)', () => {
  const refusedBy = (code: 'request-limit' | 'search-running') =>
    new StationSearchRequests(
      partial<StationChangeTests>({
        request: async () => ({
          outcome: 'refused',
          code,
          reason: 'Refused.',
        }),
      }),
      partial<SearchRepository>({}),
      partial<ConfigPullRequestRepository>({}),
      partial<CanaryRepository>({}),
      partial<CandidateRepository>({}),
      partial<ClockPort>({
        now: () => new Date('2026-10-01T23:30:00.000Z'),
      }),
      partial<TransactionPort>({}),
    ).request({
      workspaceId: 'ws_1',
      teamId: 'team_1',
      lineId: 'line_1',
      stationId: 'station_1',
      requester: null,
      name: NAME,
      hypothesis: 'The agents skip the CHANGELOG.',
    });

  it('says the station takes it again once its request count resets', async () => {
    expect(await refusedBy('request-limit')).toEqual({
      outcome: 'refused',
      reason: 'Refused.',
      retryAt: new Date('2026-10-02T00:00:00.000Z'),
    });
  });

  it('says a busy station is looked at again within the hour', async () => {
    expect(await refusedBy('search-running')).toEqual({
      outcome: 'refused',
      reason: 'Refused.',
      retryAt: new Date('2026-10-02T00:30:00.000Z'),
    });
  });
});
