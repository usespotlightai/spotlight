import { changeStatusOf } from '@replays/domain/services/change-status';
import {
  outranked,
  waitedPickOf,
  waitTurnOf,
} from '@replays/domain/services/waiting-picks';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import type { CandidateProof } from '@replays/domain/value-objects/candidate-proof';
import { SearchId } from '@replays/domain/value-objects/search-id.vo';
import type { SearchPick } from '@replays/domain/value-objects/search-pick';
import { StationBlock } from '@replays/domain/value-objects/station-block.vo';
import { StationFingerprint } from '@replays/domain/value-objects/station-fingerprint.vo';
import type { StationSearchRead } from '@replays/domain/value-objects/station-search-read';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { describe, expect, it } from 'vitest';

const block = (fields: Record<string, unknown> = {}) =>
  StationBlock.of({ key: 'implementation', kind: 'work', ...fields });

const SEED = block({ prompt: 'Build it.', tools: ['checks'] });
// The waiting fix writes the prompt only.
const FIX = {
  from: SEED,
  to: block({ ...SEED.value, prompt: 'Build it. Run bash once.' }),
};

const SEED_FINGERPRINT = StationFingerprint.of('a'.repeat(64));
const MERGED = StationFingerprint.of('b'.repeat(64));

const PROOFS: readonly CandidateProof[] = [];
const PICKED: SearchPick = {
  outcome: 'picked',
  candidateId: CandidateId.of('candidate_fix'),
  proofs: PROOFS,
};

const liveAfter = (fields: Record<string, unknown>) => {
  const live = block({ ...SEED.value, ...fields });

  return { fingerprint: MERGED, status: changeStatusOf(FIX, live) };
};

describe('a pick that waited for another config pull request (R11-P1-104)', () => {
  it('stands while the live config is still the seed it was proved on, as after the other pull request closed', () => {
    expect(
      waitedPickOf(PICKED, SEED_FINGERPRINT, {
        fingerprint: SEED_FINGERPRINT,
        status: { kind: 'pending' },
      }),
    ).toBe(PICKED);
  });

  it('stands when the merged change wrote only fields it leaves alone, as an open config pull request stays open (R11-P2-95)', () => {
    expect(
      waitedPickOf(PICKED, SEED_FINGERPRINT, liveAfter({ tools: [] })),
    ).toBe(PICKED);
  });

  it('declines as live-changed, keeping its proofs, when the merged change wrote a field it writes too', () => {
    expect(
      waitedPickOf(
        PICKED,
        SEED_FINGERPRINT,
        liveAfter({ prompt: 'Build it. Use bash once.' }),
      ),
    ).toEqual({ outcome: 'declined', reason: 'live-changed', proofs: PROOFS });
    expect(
      waitedPickOf(PICKED, SEED_FINGERPRINT, {
        fingerprint: MERGED,
        status: null,
      }),
    ).toMatchObject({ reason: 'live-changed' });
  });

  it('declines as live-changed when the live config already writes what it writes', () => {
    expect(
      waitedPickOf(
        PICKED,
        SEED_FINGERPRINT,
        liveAfter({ prompt: 'Build it. Run bash once.' }),
      ),
    ).toMatchObject({ outcome: 'declined', reason: 'live-changed' });
  });

  it('stands without a live config: the station is gone, which the pick already says', () => {
    expect(waitedPickOf(PICKED, SEED_FINGERPRINT, null)).toBe(PICKED);
  });

  it('leaves a decline as it is', () => {
    const declined: SearchPick = {
      outcome: 'declined',
      reason: 'no-candidate',
    };

    expect(
      waitedPickOf(declined, SEED_FINGERPRINT, liveAfter({ prompt: 'Other.' })),
    ).toBe(declined);
  });
});

const AT = (time: string): Date => new Date(`2026-10-01T${time}:00.000Z`);

const OPENAPI = '{"mode":"failing-tool-call","failure":"openapi"}';
const BASH = '{"mode":"failing-tool-call","failure":"bash"}';

const searchOf = (
  id: string,
  over: {
    readonly started: string;
    readonly ended?: string;
    readonly pattern?: string;
    readonly state?: StationSearchRead['state'];
    readonly pick?: SearchPick | null;
  },
): StationSearchRead => ({
  searchId: SearchId.of(id),
  stationId: StationId.of('station_4f8dd738'),
  pattern: over.pattern ?? OPENAPI,
  objective: 'pattern',
  state: over.state ?? (over.ended === undefined ? 'searching' : 'finished'),
  pick: over.pick ?? null,
  startedAt: AT(over.started),
  endedAt: over.ended === undefined ? null : AT(over.ended),
});

const WAITS: SearchPick = { outcome: 'declined', reason: 'pull-request-open' };
const PICKED_FIX: SearchPick = {
  outcome: 'picked',
  candidateId: CandidateId.of('candidate_fix'),
};
const turnOf = (
  candidates: readonly StationSearchRead[],
  atStation: readonly StationSearchRead[],
  over: { pullRequestOpen?: boolean; opened?: readonly string[] } = {},
) =>
  waitTurnOf({
    candidates,
    atStation,
    pullRequestOpen: over.pullRequestOpen ?? false,
    opened: new Set(over.opened ?? []),
  });

describe('which pick that waited for another config pull request is made again (R11-P1-105)', () => {
  // Station 4f8dd738: the openapi search started first and declined last; the bash search, for another pattern, started and picked while it ran.
  const openapi = searchOf('openapi', {
    started: '12:34',
    ended: '22:44',
    pick: WAITS,
  });
  const bash = searchOf('bash', {
    started: '18:08',
    ended: '21:25',
    pattern: BASH,
    pick: PICKED_FIX,
  });

  it('is the long-waiting pick, which no search for its pattern decided after', () => {
    expect(outranked(openapi, [openapi, bash])).toBe(false);
    expect(turnOf([openapi], [openapi, bash])).toEqual({
      turn: openapi,
      superseded: [],
      confirmed: [],
      pending: 'waiting',
    });
  });

  it('is outranked only by a search for its pattern with a result decided after it, the id breaking a tie', () => {
    const decided = (id: string, ended: string, pick: SearchPick) =>
      searchOf(id, { started: '20:00', ended, pick });

    expect(outranked(openapi, [decided('later', '23:10', PICKED_FIX)])).toBe(
      true,
    );
    expect(outranked(openapi, [decided('later', '23:10', WAITS)])).toBe(true);
    expect(outranked(openapi, [decided('z_tie', '22:44', PICKED_FIX)])).toBe(
      true,
    );
    expect(outranked(openapi, [decided('a_tie', '22:44', PICKED_FIX)])).toBe(
      false,
    );
    // Another pattern has no newer result for this one.
    expect(
      outranked(openapi, [
        searchOf('bash', {
          started: '23:00',
          ended: '23:30',
          pattern: BASH,
          pick: PICKED_FIX,
        }),
      ]),
    ).toBe(false);
  });

  it('is not outranked by a search with no result: stopped, running, or ended without a change', () => {
    const stopped = searchOf('stopped', {
      started: '23:00',
      ended: '23:00',
      state: 'stopped',
    });
    const declined = searchOf('declined', {
      started: '23:00',
      ended: '23:30',
      pick: { outcome: 'declined', reason: 'no-candidate' },
    });
    const running = searchOf('running', { started: '23:00' });

    for (const other of [stopped, declined, running]) {
      expect(outranked(openapi, [openapi, other])).toBe(false);
    }
    expect(turnOf([openapi], [openapi, stopped, declined]).turn).toBe(openapi);
    // One for its pattern still runs, started after it decided: it waits for that result, and is not superseded.
    expect(turnOf([openapi], [openapi, running])).toEqual({
      turn: null,
      superseded: [],
      confirmed: [],
      pending: null,
    });
  });

  it('decides when it was made, not when its search ended, as after a reopened gate (a)', () => {
    // Its gate reopened, and it declined weeks after its search ended.
    const reopened = searchOf('openapi', {
      started: '12:34',
      ended: '13:00',
      pick: { ...WAITS, decidedAt: new Date('2026-10-20T09:00:00.000Z') },
    });
    const between = searchOf('between', {
      started: '14:00',
      ended: '15:00',
      pick: PICKED_FIX,
    });

    expect(outranked(reopened, [reopened, between])).toBe(false);
    expect(turnOf([reopened], [reopened, between]).turn).toBe(reopened);
  });

  it('of two for one pattern, is the one decided last; of two patterns, the one decided first goes first', () => {
    const earlier = searchOf('earlier', {
      started: '18:08',
      ended: '21:25',
      pick: WAITS,
    });

    expect(turnOf([openapi, earlier], [openapi, earlier])).toEqual({
      turn: openapi,
      superseded: [earlier],
      confirmed: [],
      pending: 'waiting',
    });

    const bashWaits = searchOf('bash', {
      started: '18:08',
      ended: '21:25',
      pattern: BASH,
      pick: WAITS,
    });

    expect(turnOf([openapi, bashWaits], [openapi, bashWaits])).toEqual({
      turn: bashWaits,
      superseded: [],
      confirmed: [],
      pending: 'waiting',
    });
  });

  it('waits while a config pull request is open or one made again is to open', () => {
    expect(turnOf([openapi], [openapi], { pullRequestOpen: true })).toEqual({
      turn: null,
      superseded: [],
      confirmed: [],
      pending: null,
    });

    const again = searchOf('again', {
      started: '10:00',
      ended: '11:00',
      pattern: BASH,
      pick: { ...PICKED_FIX, repicked: true },
    });

    expect(turnOf([openapi, again], [openapi, again]).pending).toBe('opening');
    expect(turnOf([openapi, again], [openapi, again]).turn).toBeNull();
    expect(
      turnOf([openapi, again], [openapi, again], { opened: ['again'] }).turn,
    ).toBe(openapi);
  });

  it('takes back a pick superseded before R11-P1-105 that no search outranks, never one superseded since, so it does not loop', () => {
    const mistaken = searchOf('openapi', {
      started: '12:34',
      ended: '22:44',
      pick: { outcome: 'declined', reason: 'superseded' },
    });
    const since = searchOf('openapi', {
      started: '12:34',
      ended: '22:44',
      pick: {
        outcome: 'declined',
        reason: 'superseded',
        decidedAt: AT('23:40'),
      },
    });
    const after = searchOf('after', {
      started: '23:00',
      ended: '23:30',
      pick: PICKED_FIX,
    });

    expect(turnOf([mistaken], [mistaken, bash]).turn).toBe(mistaken);
    expect(turnOf([mistaken], [mistaken, bash]).confirmed).toEqual([]);
    // Outranked after all: it gets the time this is known, and is not looked at again.
    expect(turnOf([mistaken], [mistaken, bash, after])).toMatchObject({
      turn: null,
      superseded: [],
      confirmed: [mistaken],
    });
    expect(turnOf([since], [since, bash]).turn).toBeNull();
  });
});
