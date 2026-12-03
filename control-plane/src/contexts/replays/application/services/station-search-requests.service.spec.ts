import type { StationSearchAsk } from '@replays/application/ports/station-search-requests.port';
import type { StationChangeTests } from '@replays/application/services/station-change-tests.service';
import { StationSearchRequests } from '@replays/application/services/station-search-requests.service';
import type { Search } from '@replays/domain/aggregates/search.aggregate';
import type { SearchRepository } from '@replays/domain/repositories/search.repository';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { CandidateName } from '@replays/domain/value-objects/candidate-name.vo';
import { Hypothesis } from '@replays/domain/value-objects/hypothesis.vo';
import { SearchAsk } from '@replays/domain/value-objects/search-ask.vo';
import type { SearchPick } from '@replays/domain/value-objects/search-pick';
import { SearchRequest } from '@replays/domain/value-objects/search-request.vo';
import type { SearchStopReason } from '@replays/domain/value-objects/search-stop-reason';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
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
  readonly pick?: SearchPick | null;
  readonly stopReason?: SearchStopReason | null;
  readonly asked?: readonly string[];
  readonly dropped?: boolean;
  readonly asking?: { readonly briefed: boolean };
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
    briefed: () => shape.asking?.briefed ?? false,
    agentProposedFor: () => false,
  });
};

const progressOf = (searches: readonly Search[]) =>
  new StationSearchRequests(
    partial<StationChangeTests>({}),
    partial<SearchRepository>({ ofStation: async () => searches }),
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

  it('proposed a change once the search picked a candidate', async () => {
    expect(
      await progressOf([
        aSearch({
          pick: { outcome: 'picked', candidateId: CandidateId.of('cand_x') },
          stopReason: 'iterations-spent',
        }),
      ]),
    ).toEqual({ state: 'proposed' });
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
      reason:
        'Spotlight did not replay the candidate: the search reached its ceiling first.',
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
      reason:
        'No candidate did better than the live config on the held-out tasks.',
    });
    expect(await progressOf([aSearch({ stopReason: 'seed-failed' })])).toEqual({
      state: 'ended',
      reason: 'The replay of the live config failed.',
    });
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
      reason:
        'The search agent proposed no change to the config after it was asked, so Spotlight replayed nothing for it.',
    });
    expect(
      await progressOf([aSearch({ ...declined, asking: { briefed: false } })]),
    ).toEqual({
      state: 'ended',
      reason:
        'The search agent never took it up: the search reached its ceiling first.',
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
        activeAtStation: async () => active,
        locked: async () => active,
        save: async (search) => {
          saved.push(search);
        },
      }),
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
