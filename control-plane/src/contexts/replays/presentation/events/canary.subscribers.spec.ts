import type { ConcludeCanaries } from '@replays/application/services/conclude-canaries.service';
import type { ReadCanaries } from '@replays/application/services/read-canaries.service';
import type { SearchSchedules } from '@replays/application/services/search-schedules.service';
import type { StartProposedCanaries } from '@replays/application/services/start-proposed-canaries.service';
import { ConfigPullRequestClosed } from '@replays/domain/events/config-pull-request-closed.event';
import { ConfigPullRequestMerged } from '@replays/domain/events/config-pull-request-merged.event';
import { STATION } from '@replays/domain/replays.fake-spec';
import { ConfigPullRequestId } from '@replays/domain/value-objects/config-pull-request-id.vo';
import { StationFingerprint } from '@replays/domain/value-objects/station-fingerprint.vo';
import { canarySubscribers } from '@replays/presentation/events/canary.subscribers';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { describe, expect, it } from 'vitest';

const ONE = ConfigPullRequestId.of('pr_one');
const AT = new Date('2026-12-16T12:00:00Z');
const LATER = new Date('2026-12-16T12:05:00Z');

const heard = async (event: DomainEvent) => {
  const told: unknown[] = [];
  const subscribers = canarySubscribers(
    partial<ConcludeCanaries>({
      pullRequestMerged: async (id) => {
        told.push(['merged', id.value]);
      },
      pullRequestClosed: async (id, closedAt) => {
        told.push(['closed', id.value, closedAt]);
      },
    }),
    partial<SearchSchedules>({}),
    partial<StartProposedCanaries>({}),
    partial<ReadCanaries>({}),
  );

  for (const each of subscribers) {
    if (each.kinds.includes(event.kind)) {
      await each.handle(event, { id: 'record_1', recordedAt: LATER });
    }
  }

  return told;
};

describe('canarySubscribers', () => {
  it('passes a close on as a close, with the time the pull request closed', async () => {
    expect(
      await heard(
        new ConfigPullRequestClosed(
          ONE,
          STATION.workspaceId,
          STATION.teamId,
          STATION.stationId,
          'by-person',
          StationFingerprint.of('a'.repeat(64)),
          StationFingerprint.of('b'.repeat(64)),
          AT,
        ),
      ),
    ).toEqual([['closed', 'pr_one', AT]]);
  });

  it('passes a merge on as a merge', async () => {
    expect(
      await heard(
        new ConfigPullRequestMerged(
          ONE,
          STATION.workspaceId,
          STATION.teamId,
          STATION.stationId,
          AT,
        ),
      ),
    ).toEqual([['merged', 'pr_one']]);
  });
});
