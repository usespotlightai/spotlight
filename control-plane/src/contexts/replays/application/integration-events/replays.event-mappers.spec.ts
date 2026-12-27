import { REPLAYS_EVENT_MAPPERS } from '@replays/application/integration-events/replays.event-mappers';
import { CanaryEnded } from '@replays/domain/events/canary-ended.event';
import { ConfigPullRequestClosed } from '@replays/domain/events/config-pull-request-closed.event';
import { ConfigPullRequestFailed } from '@replays/domain/events/config-pull-request-failed.event';
import { ConfigPullRequestMerged } from '@replays/domain/events/config-pull-request-merged.event';
import { ConfigPullRequestReopened } from '@replays/domain/events/config-pull-request-reopened.event';
import { ConfigPullRequestReverted } from '@replays/domain/events/config-pull-request-reverted.event';
import { ReplayLetGoOfSet } from '@replays/domain/events/replay-let-go-of-set.event';
import { ReplaySetEntriesChanged } from '@replays/domain/events/replay-set-entries-changed.event';
import { SearchCandidatePicked } from '@replays/domain/events/search-candidate-picked.event';
import { SearchEnded } from '@replays/domain/events/search-ended.event';
import { SearchPickDeclined } from '@replays/domain/events/search-pick-declined.event';
import { SearchReplaysPlanned } from '@replays/domain/events/search-replays-planned.event';
import { StationCalibrationChanged } from '@replays/domain/events/station-calibration-changed.event';
import { CanaryId } from '@replays/domain/value-objects/canary-id.vo';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { ConfigPullRequestId } from '@replays/domain/value-objects/config-pull-request-id.vo';
import { ConfigPullRequestReason } from '@replays/domain/value-objects/config-pull-request-reason.vo';
import { ReplayId } from '@replays/domain/value-objects/replay-id.vo';
import { ReplaySetId } from '@replays/domain/value-objects/replay-set-id.vo';
import { SearchId } from '@replays/domain/value-objects/search-id.vo';
import { StationFingerprint } from '@replays/domain/value-objects/station-fingerprint.vo';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const SEARCH = SearchId.of('search_1');

const WORKSPACE = WorkspaceId.of('ws_1');

const published = (event: DomainEvent) =>
  REPLAYS_EVENT_MAPPERS.filter((each) => each.from === event.kind).flatMap(
    (each) => {
      const mapped = each.map(event, new Date('2026-12-01T10:00:00.000Z'));

      return mapped ? [mapped] : [];
    },
  );

const SETTLED = {
  kind: 'replays.search-settled.v1',
  searchId: 'search_1',
  workspaceId: 'ws_1',
};

describe('what replays tells other contexts', () => {
  it('publishes that a search settled once it picked a candidate or picked none', () => {
    expect(
      published(
        new SearchCandidatePicked(SEARCH, WORKSPACE, CandidateId.of('cand_1')),
      ),
    ).toEqual([SETTLED]);
    expect(
      published(new SearchPickDeclined(SEARCH, WORKSPACE, 'no-candidate')),
    ).toEqual([SETTLED]);
  });

  it('publishes that a replay let go of its station’s replay set (DOP-46)', () => {
    expect(
      published(
        new ReplayLetGoOfSet(
          ReplayId.of('replay_1'),
          WORKSPACE,
          LineId.of('line_1'),
          StationId.of('station_1'),
        ),
      ),
    ).toEqual([
      {
        kind: 'replays.replay-let-go-of-set.v1',
        workspaceId: 'ws_1',
        lineId: 'line_1',
        stationId: 'station_1',
      },
    ]);
  });

  it('publishes that a search settled when it stopped short, but not when it finished and still picks', () => {
    expect(
      published(
        new SearchEnded(
          SEARCH,
          WORKSPACE,
          'stopped',
          'seed-unjudged',
          null,
          [],
        ),
      ),
    ).toEqual([SETTLED]);
    expect(
      published(
        new SearchEnded(
          SEARCH,
          WORKSPACE,
          'finished',
          'ceiling-reached',
          null,
          [],
        ),
      ),
    ).toEqual([]);
  });

  it('publishes that a config pull request settled once it merged, closed, failed to open or was undone, but not when it reopened', () => {
    const id = ConfigPullRequestId.of('cpr_1');
    const team = TeamId.of('team_1');
    const station = StationId.of('station_1');
    const at = new Date('2026-12-01T10:00:00.000Z');
    const fingerprint = StationFingerprint.of('a'.repeat(64));
    const settled = {
      kind: 'replays.config-pull-request-settled.v1',
      pullRequestId: 'cpr_1',
      workspaceId: 'ws_1',
    };

    expect(
      [
        new ConfigPullRequestMerged(id, WORKSPACE, team, station, at),
        new ConfigPullRequestClosed(
          id,
          WORKSPACE,
          team,
          station,
          'by-person',
          fingerprint,
          fingerprint,
          at,
        ),
        new ConfigPullRequestFailed(
          id,
          WORKSPACE,
          ConfigPullRequestReason.noSource('delivery'),
        ),
        new ConfigPullRequestReverted(
          id,
          WORKSPACE,
          team,
          station,
          PullRequestUrl.of('https://github.com/acme/config/pull/9'),
          at,
          StationFingerprint.of('a'.repeat(64)),
          StationFingerprint.of('b'.repeat(64)),
        ),
      ].flatMap(published),
    ).toEqual([settled, settled, settled, settled]);
    const ended = (state: CanaryEnded['state']) =>
      published(
        new CanaryEnded(
          CanaryId.of('canary_1'),
          WORKSPACE,
          team,
          LineId.of('line_1'),
          station,
          id,
          state,
          state === 'passed' ? 'no-worse' : 'stopped-by-person',
          'suggest',
          fingerprint,
          StationFingerprint.of('b'.repeat(64)),
          at,
        ),
      );

    const pullRequestSettled = (state: CanaryEnded['state']) =>
      ended(state).filter((each) => each.kind === settled.kind);

    expect([
      ...pullRequestSettled('passed'),
      ...pullRequestSettled('failed'),
    ]).toEqual([settled, settled]);
    expect([
      ...pullRequestSettled('stopped'),
      ...pullRequestSettled('inconclusive'),
    ]).toEqual([]);
    // Whatever its end, a canary frees what it held of the line's month (R11-P3-27).
    expect(ended('stopped')).toEqual([
      {
        kind: 'replays.search-terms-changed.v1',
        workspaceId: 'ws_1',
        lineId: 'line_1',
        stationId: null,
      },
    ]);
    expect(
      published(
        new ConfigPullRequestReopened(
          id,
          WORKSPACE,
          team,
          station,
          'by-person',
          fingerprint,
          at,
        ),
      ),
    ).toEqual([]);
  });

  it('publishes that what a station’s search is decided on changed, once a calibration is read or a search plans its replays (R11-P3-27)', () => {
    expect(
      [
        new StationCalibrationChanged(
          WORKSPACE,
          LineId.of('line_1'),
          StationId.of('station_1'),
        ),
        new SearchReplaysPlanned(SEARCH, WORKSPACE, [], LineId.of('line_1')),
        new SearchReplaysPlanned(SEARCH, WORKSPACE, [], null),
        // A set that changed may now hold out enough tasks for a search it refused (R11-P3-36).
        new ReplaySetEntriesChanged(
          ReplaySetId.of('set_1'),
          WORKSPACE,
          LineId.of('line_1'),
          StationId.of('station_1'),
          true,
        ),
      ].flatMap(published),
    ).toEqual([
      {
        kind: 'replays.search-terms-changed.v1',
        workspaceId: 'ws_1',
        lineId: 'line_1',
        stationId: 'station_1',
      },
      {
        kind: 'replays.search-terms-changed.v1',
        workspaceId: 'ws_1',
        lineId: 'line_1',
        stationId: null,
      },
      {
        kind: 'replays.search-terms-changed.v1',
        workspaceId: 'ws_1',
        lineId: null,
        stationId: null,
      },
      {
        kind: 'replays.search-terms-changed.v1',
        workspaceId: 'ws_1',
        lineId: 'line_1',
        stationId: 'station_1',
      },
    ]);
  });

  it('publishes nothing for a set that only took other runs in their place, but does for one recorded before its size was kept', () => {
    const changed = (sizeChanged: boolean | null) =>
      published(
        new ReplaySetEntriesChanged(
          ReplaySetId.of('set_1'),
          WORKSPACE,
          LineId.of('line_1'),
          StationId.of('station_1'),
          sizeChanged,
        ),
      );

    expect(changed(false)).toEqual([]);
    expect(changed(null)).toHaveLength(1);
    // As a stored event without the field is read back.
    expect(
      changed(partial<ReplaySetEntriesChanged>({}).sizeChanged),
    ).toHaveLength(1);
  });
});
