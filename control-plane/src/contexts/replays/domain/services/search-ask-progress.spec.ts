import type { Search } from '@replays/domain/aggregates/search.aggregate';
import {
  searchAskProgressOf,
  waitsForOf,
} from '@replays/domain/services/search-ask-progress';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { CandidateName } from '@replays/domain/value-objects/candidate-name.vo';
import { Hypothesis } from '@replays/domain/value-objects/hypothesis.vo';
import { SearchAsk } from '@replays/domain/value-objects/search-ask.vo';
import { SearchGate } from '@replays/domain/value-objects/search-gate.vo';
import { SearchId } from '@replays/domain/value-objects/search-id.vo';
import type { SearchPick } from '@replays/domain/value-objects/search-pick';
import { SearchRequest } from '@replays/domain/value-objects/search-request.vo';
import type { SearchStopReason } from '@replays/domain/value-objects/search-stop-reason';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { describe, expect, it } from 'vitest';

const NAME = 'pattern-dd14b3fe';

const SEARCH = SearchId.of('search_1');

const PROPOSED = {
  state: 'proposed',
  searchId: SEARCH,
  candidateId: CandidateId.of('cand_x'),
};

const requestNamed = (name: string) =>
  SearchRequest.of({
    candidateId: CandidateId.of(`cand_${name}`),
    name: CandidateName.searched(name),
    requestedBy: UserId.of('user_1'),
  });

interface Shape {
  readonly startedAt?: Date;
  readonly isActive?: boolean;
  readonly awaitsPick?: boolean;
  readonly pick?: SearchPick | null;
  readonly stopReason?: SearchStopReason | null;
  readonly asked?: readonly string[];
  readonly dropped?: boolean;
  readonly asks?: readonly string[];
  readonly answered?: boolean;
  readonly unwritable?: string;
  readonly briefed?: boolean;
  readonly gate?: SearchGate | null;
  readonly waiting?: boolean;
  readonly gateShort?: boolean;
  readonly gateStoppedFor?: Search['gateStoppedFor'];
  readonly endedAt?: Date;
}

const askNamed = (name: string) =>
  SearchAsk.of({
    id: CandidateId.of(`ask_${name}`),
    name: CandidateName.searched(name),
    hypothesis: Hypothesis.of('The agents keep skipping the CHANGELOG.'),
    requestedBy: UserId.of('user_1'),
    from: 1,
  });

const aSearch = (shape: Shape): Search => {
  const requests = (shape.asked ?? (shape.asks ? [] : [NAME])).map(
    requestNamed,
  );

  return partial<Search>({
    id: SEARCH,
    startedAt: shape.startedAt ?? new Date('2026-11-30T01:00:00.000Z'),
    isActive: shape.isActive ?? false,
    awaitsPick: shape.awaitsPick ?? false,
    pick: shape.pick ?? null,
    stopReason: shape.stopReason ?? null,
    requested: requests,
    dropped: shape.dropped ? requests : [],
    asks: (shape.asks ?? []).map(askNamed),
    agentProposedFor: () => shape.answered ?? false,
    unwritableFor: () => shape.unwritable ?? null,
    briefed: () => shape.briefed ?? true,
    gate: shape.gate ?? null,
    waitsForGateTasks: shape.waiting ?? false,
    gateShort: shape.gateShort ?? false,
    gateStoppedFor: shape.gateStoppedFor ?? null,
    waitsForPullRequest:
      shape.pick?.outcome === 'declined' &&
      shape.pick.reason === 'pull-request-open',
    endedAt: shape.endedAt ?? null,
  });
};

const progressOf = (searches: readonly Search[]) =>
  searchAskProgressOf(searches, NAME);

describe('the progress of a candidate asked of a station search', () => {
  it('is searching while the search runs or still picks', () => {
    expect(progressOf([aSearch({ isActive: true })])).toEqual({
      state: 'searching',
    });
    expect(progressOf([aSearch({ awaitsPick: true })])).toEqual({
      state: 'searching',
    });
  });

  it('waits, and says for how many more tasks and until when, while the search waits for new tasks to gate on', () => {
    const frozen = new Date('2026-12-01T00:00:00.000Z');
    const gate = SearchGate.of({ needed: 6, waitDays: 21 })
      .frozenAt(frozen)
      .found([
        { taskId: TaskId.of('task_1'), runId: RunId.of('run_1'), at: frozen },
        { taskId: TaskId.of('task_2'), runId: RunId.of('run_2'), at: frozen },
      ]);

    expect(
      progressOf([aSearch({ isActive: true, waiting: true, gate })]),
    ).toEqual({
      state: 'waiting',
      missing: 4,
      needed: 6,
      until: new Date('2026-12-22T00:00:00.000Z'),
    });
  });

  it('keeps a proven pick that waits for another config pull request from ending, since the search finished (R11-P1-104)', () => {
    const endedAt = new Date('2026-12-02T00:00:00.000Z');

    expect(
      progressOf([
        aSearch({
          pick: { outcome: 'declined', reason: 'pull-request-open' },
          endedAt,
        }),
      ]),
    ).toEqual({ state: 'pick-waiting', since: endedAt });
  });

  it('ended inconclusive, saying why, when too few new tasks came within the wait', () => {
    const gate = SearchGate.of({ needed: 6, waitDays: 21 })
      .frozenAt(new Date('2026-12-01T00:00:00.000Z'))
      .found([
        {
          taskId: TaskId.of('task_1'),
          runId: RunId.of('run_1'),
          at: new Date('2026-12-02T00:00:00.000Z'),
        },
      ]);

    expect(
      progressOf([
        aSearch({
          pick: { outcome: 'declined', reason: 'inconclusive', compared: 1 },
          stopReason: 'iterations-spent',
          gate,
          gateShort: true,
        }),
      ]),
    ).toMatchObject({
      state: 'ended',
      comparedOn: null,
      end: {
        kind: 'inconclusive',
        compared: 1,
        gateShort: { needed: 6, found: 1, days: 21 },
      },
    });
  });

  it('stopped, for what closed its gate, when it was stopped while it gated again after it finished', () => {
    const stopped = progressOf([
      aSearch({
        pick: { outcome: 'declined', reason: 'inconclusive' },
        stopReason: 'iterations-spent',
        gateStoppedFor: 'turned-off',
      }),
    ]);

    expect(stopped).toMatchObject({
      state: 'ended',
      end: { kind: 'stopped', reason: 'turned-off' },
    });
    expect(stopped.state === 'ended' && waitsForOf(stopped.end)).toBe('retry');
  });

  it('proposed a change once the search picked a candidate, and names the search and its pick', () => {
    expect(
      progressOf([
        aSearch({
          pick: { outcome: 'picked', candidateId: CandidateId.of('cand_x') },
          stopReason: 'iterations-spent',
        }),
      ]),
    ).toEqual(PROPOSED);
  });

  it('ended without a change when the search picked none, and says whether it replayed the candidate', () => {
    expect(
      progressOf([
        aSearch({
          pick: { outcome: 'declined', reason: 'no-candidate' },
          stopReason: 'ceiling-reached',
          dropped: true,
        }),
      ]),
    ).toEqual({
      state: 'ended',
      comparedOn: null,
      end: {
        kind: 'declined',
        reason: 'no-candidate',
        stopReason: 'ceiling-reached',
        replayed: false,
      },
    });
    expect(
      progressOf([
        aSearch({
          pick: { outcome: 'declined', reason: 'no-held-out-gain' },
          stopReason: 'iterations-spent',
        }),
      ]),
    ).toEqual({
      state: 'ended',
      comparedOn: null,
      end: {
        kind: 'declined',
        reason: 'no-held-out-gain',
        stopReason: 'iterations-spent',
        replayed: true,
      },
    });
  });

  it('ended without a change when the search stopped short, and is still searching when it stopped for another reason', () => {
    expect(progressOf([aSearch({ stopReason: 'seed-failed' })])).toEqual({
      state: 'ended',
      comparedOn: null,
      end: { kind: 'stopped', reason: 'seed-failed' },
    });
    expect(progressOf([aSearch({ stopReason: 'ceiling-reached' })])).toEqual({
      state: 'searching',
    });
  });

  it('reads the newest search that took the asked candidate, and is gone when none did', () => {
    expect(
      progressOf([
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
      ]),
    ).toEqual({ state: 'searching' });
    expect(progressOf([aSearch({ asked: ['pattern-other'] })])).toEqual({
      state: 'gone',
    });
    expect(progressOf([])).toEqual({ state: 'gone' });
  });

  it('follows an ask the way it follows a requested candidate', () => {
    expect(progressOf([aSearch({ asks: [NAME], isActive: true })])).toEqual({
      state: 'searching',
    });
    expect(
      progressOf([
        aSearch({
          asks: [NAME],
          pick: { outcome: 'picked', candidateId: CandidateId.of('cand_x') },
          stopReason: 'iterations-spent',
        }),
      ]),
    ).toEqual(PROPOSED);
    expect(progressOf([aSearch({ asks: ['pattern-other'] })])).toEqual({
      state: 'gone',
    });
  });

  it('ended unanswered when the search agent proposed nothing after the ask, and declined when it proposed something', () => {
    const declined = {
      pick: { outcome: 'declined', reason: 'no-candidate' },
      stopReason: 'stalled',
      asks: [NAME],
    } as const;

    expect(progressOf([aSearch(declined)])).toEqual({
      state: 'ended',
      comparedOn: null,
      end: { kind: 'unanswered' },
    });
    expect(
      progressOf([aSearch({ ...declined, unwritable: 'It holds a comment.' })]),
    ).toEqual({
      state: 'ended',
      comparedOn: null,
      end: { kind: 'unwritable', reason: 'It holds a comment.' },
    });
    expect(progressOf([aSearch({ ...declined, answered: true })])).toEqual({
      state: 'ended',
      comparedOn: null,
      end: {
        kind: 'declined',
        reason: 'no-candidate',
        stopReason: 'stalled',
        replayed: true,
      },
    });
    expect(progressOf([aSearch({ ...declined, briefed: false })])).toEqual({
      state: 'ended',
      comparedOn: null,
      end: { kind: 'unbriefed', stopReason: 'stalled' },
    });
    expect(
      progressOf([aSearch({ asks: [NAME], stopReason: 'seed-failed' })]),
    ).toEqual({
      state: 'ended',
      comparedOn: null,
      end: { kind: 'stopped', reason: 'seed-failed' },
    });
  });

  it('ended inconclusive, apart from a decline, when no candidate was compared on enough tasks', () => {
    const inconclusive = {
      pick: { outcome: 'declined', reason: 'inconclusive', compared: 4 },
      stopReason: 'ceiling-reached',
      asks: [NAME],
      answered: true,
    } as const;

    expect(progressOf([aSearch(inconclusive)])).toEqual({
      state: 'ended',
      comparedOn: null,
      end: { kind: 'inconclusive', compared: 4, stopReason: 'ceiling-reached' },
    });
    expect(
      progressOf([
        aSearch({ ...inconclusive, asks: undefined, dropped: true }),
      ]),
    ).toMatchObject({ end: { kind: 'declined', replayed: false } });
  });
});
