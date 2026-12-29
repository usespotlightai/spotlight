import {
  Canary,
  CANARY_SETTLE_ALLOWANCE_MS,
} from '@replays/domain/aggregates/canary.aggregate';
import { CanaryEndedError } from '@replays/domain/exceptions/canary-ended.error';
import type { CanaryReading } from '@replays/domain/services/canary-reading';
import { CanaryId } from '@replays/domain/value-objects/canary-id.vo';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { ConfigPullRequestId } from '@replays/domain/value-objects/config-pull-request-id.vo';
import { SearchId } from '@replays/domain/value-objects/search-id.vo';
import { StationFingerprint } from '@replays/domain/value-objects/station-fingerprint.vo';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-12-03T09:00:00.000Z');
const LATER = new Date('2026-12-04T09:00:00.000Z');
const ENDS = new Date('2026-12-17T09:00:00.000Z');

const started = (
  over: {
    basedOn?: string;
    share?: number;
    aim?: 'pattern' | 'no-worse';
    harmMargin?: number;
  } = {},
) =>
  Canary.start({
    id: CanaryId.of('canary_1'),
    station: {
      workspaceId: WorkspaceId.of('ws_1'),
      teamId: TeamId.of('team_1'),
      lineId: LineId.of('line_1'),
      stationId: StationId.of('station_1'),
    },
    pullRequestId: ConfigPullRequestId.of('pr_1'),
    searchId: SearchId.of('search_1'),
    candidateId: CandidateId.of('candidate_1'),
    basedOn: StationFingerprint.of(over.basedOn ?? 'a'.repeat(64)),
    proposing: StationFingerprint.of('b'.repeat(64)),
    commit: 'commit_1',
    plan: {
      aim: over.aim ?? 'no-worse',
      share: over.share ?? 0.3,
      margin: 0.05,
      harmMargin: over.harmMargin ?? (over.aim === 'pattern' ? 0.1 : 0.05),
      alpha: 0.05,
      decidableBy: ENDS,
      endsAt: ENDS,
      onPass: 'suggest',
      ceiling: 10,
      currency: 'USD',
    },
    approval: { by: 'review', login: 'octocat' },
    at: NOW,
  });

const reading = (decision: CanaryReading['decision']): CanaryReading => ({
  live: { runs: 40, settled: 30, costed: 30, spent: 30 },
  variant: { runs: 30, settled: 25, costed: 25, spent: 25 },
  extraCost: 0,
  extraCostAtLeast: 0,
  guards: [],
  patternFrom: null,
  decision,
});

const endedKinds = (canary: Canary) =>
  canary.pullEvents().map((each) => each.kind);

describe('a canary', () => {
  it('starts running, and refuses a share outside 20% to 50% or the config it is based on', () => {
    const canary = started();

    expect(canary.current).toBe('running');
    expect(endedKinds(canary)).toEqual(['canary.started']);
    expect(() => started({ share: 0.6 })).toThrow(InconsistentStateError);
    expect(() => started({ basedOn: 'b'.repeat(64) })).toThrow(
      InconsistentStateError,
    );
  });

  it('compares only with the live config it is based on, and with none once its station is gone', () => {
    const canary = started();

    expect(canary.comparesWith(StationFingerprint.of('a'.repeat(64)))).toBe(
      true,
    );
    expect(canary.comparesWith(StationFingerprint.of('b'.repeat(64)))).toBe(
      false,
    );
    expect(canary.comparesWith(null)).toBe(false);
  });

  it('keeps running while its reading is not clear and its window lasts', () => {
    const read = started().read(reading({ kind: 'continue' }), LATER);

    expect(read.current).toBe('running');
    expect(read.readAt).toEqual(LATER);
    expect(read.decides).toBe(true);
  });

  it('passes on a clear reading, and fails on a worse or costlier one', () => {
    const passed = started().read(
      reading({ kind: 'pass', confidence: 'high' }),
      LATER,
    );
    const worse = started().read(
      reading({ kind: 'fail', on: 'sent-back-or-held' }),
      LATER,
    );
    const costlier = started().read(
      reading({ kind: 'fail', on: 'cost' }),
      LATER,
    );

    expect([passed.current, passed.end?.because]).toEqual([
      'passed',
      'no-worse',
    ]);
    expect([worse.current, worse.end?.because]).toEqual(['failed', 'worse']);
    expect([costlier.current, costlier.end?.because]).toEqual([
      'failed',
      'costlier',
    ]);
    expect(endedKinds(passed)).toEqual(['canary.started', 'canary.ended']);
  });

  it('waits for its last runs to settle after its window, then ends inconclusive without a clear reading', () => {
    const settling = started().read(reading({ kind: 'continue' }), ENDS);
    const late = new Date(ENDS.getTime() + CANARY_SETTLE_ALLOWANCE_MS);
    const read = started().read(reading({ kind: 'continue' }), late);
    const unclear = started().read(reading({ kind: 'unclear' }), ENDS);

    expect(settling.windowEndedBy(ENDS)).toBe(true);
    expect(settling.current).toBe('running');
    expect([read.current, read.end?.because]).toEqual([
      'inconclusive',
      'window-ended',
    ]);
    expect(unclear.current).toBe('inconclusive');
    expect(unclear.confidence).toBeNull();
  });

  it('aimed at a pattern, passes as improved at high confidence or likely improved at medium, and ends inconclusive when the pattern did not clearly go down', () => {
    const high = started({ aim: 'pattern' }).read(
      reading({ kind: 'pass', confidence: 'high' }),
      LATER,
    );
    const medium = started({ aim: 'pattern' }).read(
      reading({ kind: 'pass', confidence: 'medium' }),
      ENDS,
    );
    const flat = started({ aim: 'pattern' }).read(
      reading({ kind: 'pattern-unclear' }),
      ENDS,
    );

    expect([high.current, high.end?.because, high.confidence]).toEqual([
      'passed',
      'improved',
      'high',
    ]);
    expect([medium.current, medium.end?.because, medium.confidence]).toEqual([
      'passed',
      'likely-improved',
      'medium',
    ]);
    expect([flat.current, flat.end?.because, flat.confidence]).toEqual([
      'inconclusive',
      'pattern-unclear',
      'medium',
    ]);
    expect(() => started({ aim: 'pattern', harmMargin: 0.04 })).toThrow(
      InconsistentStateError,
    );
    expect(() => started({ harmMargin: 0.1 })).toThrow(InconsistentStateError);
  });

  it('stops for a person, once, and reads nothing after it ended', () => {
    const by = UserId.of('user_1');
    const stopped = started().stop('stopped-by-person', LATER, by);

    expect(stopped.current).toBe('stopped');
    expect(stopped.end).toEqual({
      at: LATER,
      because: 'stopped-by-person',
      by,
    });
    expect(() => stopped.stop('canary-off', LATER)).toThrow(CanaryEndedError);
    expect(
      stopped.read(reading({ kind: 'pass', confidence: 'high' }), LATER),
    ).toBe(stopped);
  });

  it('ends when its pull request closed, unless that is open again and the canary started after the close', () => {
    const canary = started();
    const at = (milliseconds: number) => new Date(NOW.getTime() + milliseconds);
    const end = { at: LATER, because: 'pull-request-closed', by: null };

    expect(canary.pullRequestClosed(at(1), false, LATER).end).toEqual(end);
    expect(canary.pullRequestClosed(at(-1), false, LATER).end).toEqual(end);
    expect(canary.pullRequestClosed(at(1), true, LATER).end).toEqual(end);
    expect(canary.pullRequestClosed(at(0), true, LATER).end).toEqual(end);
    expect(canary.pullRequestClosed(at(-1), true, LATER)).toBe(canary);
  });

  it('stays as it ended when its pull request closes afterwards', () => {
    const stopped = started().stop('canary-off', LATER);

    expect(stopped.pullRequestClosed(LATER, false, ENDS)).toBe(stopped);
  });
});
