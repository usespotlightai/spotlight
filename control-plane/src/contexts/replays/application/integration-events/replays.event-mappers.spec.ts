import { REPLAYS_EVENT_MAPPERS } from '@replays/application/integration-events/replays.event-mappers';
import { CanaryEnded } from '@replays/domain/events/canary-ended.event';
import { ConfigPullRequestClosed } from '@replays/domain/events/config-pull-request-closed.event';
import { ConfigPullRequestFailed } from '@replays/domain/events/config-pull-request-failed.event';
import { ConfigPullRequestMerged } from '@replays/domain/events/config-pull-request-merged.event';
import { ConfigPullRequestReopened } from '@replays/domain/events/config-pull-request-reopened.event';
import { ConfigPullRequestReverted } from '@replays/domain/events/config-pull-request-reverted.event';
import { SearchCandidatePicked } from '@replays/domain/events/search-candidate-picked.event';
import { SearchEnded } from '@replays/domain/events/search-ended.event';
import { SearchPickDeclined } from '@replays/domain/events/search-pick-declined.event';
import { CanaryId } from '@replays/domain/value-objects/canary-id.vo';
import { CandidateId } from '@replays/domain/value-objects/candidate-id.vo';
import { ConfigPullRequestId } from '@replays/domain/value-objects/config-pull-request-id.vo';
import { ConfigPullRequestReason } from '@replays/domain/value-objects/config-pull-request-reason.vo';
import { SearchId } from '@replays/domain/value-objects/search-id.vo';
import { StationFingerprint } from '@replays/domain/value-objects/station-fingerprint.vo';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';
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

    expect([...ended('passed'), ...ended('failed')]).toEqual([
      settled,
      settled,
    ]);
    expect([...ended('stopped'), ...ended('inconclusive')]).toEqual([]);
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
});
