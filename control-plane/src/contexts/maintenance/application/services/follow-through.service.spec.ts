import type {
  RoutesPort,
  SearchAsk,
  SearchProgress,
} from '@maintenance/application/ports/routes.port';
import type { WorkPort } from '@maintenance/application/ports/work.port';
import { FollowThrough } from '@maintenance/application/services/follow-through.service';
import type { RecordCorrections } from '@maintenance/application/services/record-corrections.service';
import type { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import { RESOLVED_AFTER_MS } from '@maintenance/domain/aggregates/pattern.aggregate';
import {
  aFixingPattern,
  aSearchedPattern,
} from '@maintenance/domain/aggregates/pattern.fake-spec';
import { PatternVersionConflictError } from '@maintenance/domain/exceptions/pattern-version-conflict.error';
import type { PatternRepository } from '@maintenance/domain/repositories/pattern.repository';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const FIXED_AT = new Date('2026-10-01T10:00:00.000Z');
const LATER = new Date(FIXED_AT.getTime() + RESOLVED_AFTER_MS + 1);

describe('following maintenance through', () => {
  it('resolves the other quiet patterns when one changed since the sweep read it', async () => {
    const changed = aFixingPattern('pattern_changed', FIXED_AT);
    const quiet = aFixingPattern('pattern_quiet', FIXED_AT);
    const saved: Pattern[] = [];
    const following = new FollowThrough(
      partial<PatternRepository>({
        fixing: async () => [changed, quiet],
        save: async (pattern) => {
          if (pattern.id.equals(changed.id)) {
            throw new PatternVersionConflictError();
          }
          saved.push(pattern);
        },
      }),
      partial<RecordCorrections>({}),
      partial<WorkPort>({}),
      partial<RoutesPort>({}),
      { now: () => LATER, sleep: async () => {} },
      { inTransaction: (work) => work() },
    );

    await following.processDue();

    expect(saved.map((each) => [each.id.value, each.state])).toEqual([
      ['pattern_quiet', 'resolved'],
    ]);
  });

  const ENDED_BECAUSE =
    'Spotlight did not replay the candidate: the search reached its ceiling first.';

  const followingSearches = (
    patterns: readonly Pattern[],
    progress: (ask: SearchAsk) => SearchProgress,
    saved: Pattern[],
  ) => {
    const asked: SearchAsk[] = [];
    const following = new FollowThrough(
      partial<PatternRepository>({
        fixing: async () => [...patterns],
        fixingBySearch: async (workspaceId) =>
          patterns.filter((each) => each.workspaceId.equals(workspaceId)),
        save: async (pattern) => {
          saved.push(pattern);
        },
      }),
      partial<RecordCorrections>({}),
      partial<WorkPort>({}),
      partial<RoutesPort>({
        progress: async (ask) => {
          asked.push(ask);
          return progress(ask);
        },
      }),
      { now: () => FIXED_AT, sleep: async () => {} },
      { inTransaction: (work) => work() },
    );

    return { following, asked };
  };

  it('sends a pattern back to the team once the station search it went to settled without a config change', async () => {
    const ended = aSearchedPattern('pattern_ended', FIXED_AT);
    const running = aSearchedPattern('pattern_running', FIXED_AT);
    const saved: Pattern[] = [];
    const { following, asked } = followingSearches(
      [ended, running],
      (ask) =>
        ask.patternId.equals(ended.id)
          ? { state: 'ended', reason: ENDED_BECAUSE }
          : { state: 'searching' },
      saved,
    );

    await following.searchSettled(WorkspaceId.of('ws_1'));

    expect(asked.map((each) => each.stationId.value)).toEqual([
      'station_build',
      'station_build',
    ]);
    expect(saved.map((each) => [each.id.value, each.state])).toEqual([
      ['pattern_ended', 'surfaced'],
    ]);
    expect(saved[0]?.pullEvents()).toContainEqual(
      expect.objectContaining({
        kind: 'pattern.search-ended',
        reason: ENDED_BECAUSE,
      }),
    );
  });

  it('sends the other patterns back when a person changed one while the search settled', async () => {
    const changed = aSearchedPattern('pattern_changed', FIXED_AT);
    const ended = aSearchedPattern('pattern_ended', FIXED_AT);
    const saved: Pattern[] = [];
    const following = new FollowThrough(
      partial<PatternRepository>({
        fixingBySearch: async () => [changed, ended],
        save: async (pattern) => {
          if (pattern.id.equals(changed.id)) {
            throw new PatternVersionConflictError();
          }
          saved.push(pattern);
        },
      }),
      partial<RecordCorrections>({}),
      partial<WorkPort>({}),
      partial<RoutesPort>({
        progress: async () => ({ state: 'ended', reason: ENDED_BECAUSE }),
      }),
      { now: () => FIXED_AT, sleep: async () => {} },
      { inTransaction: (work) => work() },
    );

    await following.searchSettled(WorkspaceId.of('ws_1'));

    expect(saved.map((each) => [each.id.value, each.state])).toEqual([
      ['pattern_ended', 'surfaced'],
    ]);
  });

  it('keeps a pattern fixing while its search proposed a config change, or when no search holds it', async () => {
    const saved: Pattern[] = [];

    for (const state of ['proposed', 'gone'] as const) {
      const { following } = followingSearches(
        [aSearchedPattern(`pattern_${state}`, FIXED_AT)],
        () => ({ state }),
        saved,
      );

      await following.searchSettled(WorkspaceId.of('ws_1'));
    }

    expect(saved).toEqual([]);
  });

  it('finds on its sweep a pattern whose search ended while nothing heard it, as one stuck since before this release', async () => {
    const saved: Pattern[] = [];
    const { following } = followingSearches(
      [
        aSearchedPattern('pattern_stuck', FIXED_AT),
        aFixingPattern('pattern_task', FIXED_AT),
      ],
      () => ({ state: 'ended', reason: ENDED_BECAUSE }),
      saved,
    );

    await following.processDue();

    expect(saved.map((each) => [each.id.value, each.state])).toEqual([
      ['pattern_stuck', 'surfaced'],
    ]);
  });
});
