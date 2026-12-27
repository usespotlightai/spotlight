import type { CanaryEnded } from '@replays/domain/events/canary-ended.event';
import type { CanaryStarted } from '@replays/domain/events/canary-started.event';
import type { ConfigPullRequestBlocked } from '@replays/domain/events/config-pull-request-blocked.event';
import type { ConfigPullRequestClosed } from '@replays/domain/events/config-pull-request-closed.event';
import type { ConfigPullRequestFailed } from '@replays/domain/events/config-pull-request-failed.event';
import type { ConfigPullRequestMerged } from '@replays/domain/events/config-pull-request-merged.event';
import type { ConfigPullRequestReverted } from '@replays/domain/events/config-pull-request-reverted.event';
import type { ConfigPullRequestUnblocked } from '@replays/domain/events/config-pull-request-unblocked.event';
import type { ReplayLetGoOfSet } from '@replays/domain/events/replay-let-go-of-set.event';
import type { ReplaySetEntriesChanged } from '@replays/domain/events/replay-set-entries-changed.event';
import type { SearchCandidatePicked } from '@replays/domain/events/search-candidate-picked.event';
import type { SearchEnded } from '@replays/domain/events/search-ended.event';
import type { SearchPickDeclined } from '@replays/domain/events/search-pick-declined.event';
import type { SearchReplaysPlanned } from '@replays/domain/events/search-replays-planned.event';
import type { StationCalibrationChanged } from '@replays/domain/events/station-calibration-changed.event';
import {
  CONFIG_PULL_REQUEST_SETTLED,
  type ConfigPullRequestSettledIntegrationEvent,
} from '@shared-kernel/application/integration-events/config-pull-request-settled.integration-event';
import {
  REPLAY_LET_GO_OF_SET,
  type ReplayLetGoOfSetIntegrationEvent,
} from '@shared-kernel/application/integration-events/replay-let-go-of-set.integration-event';
import {
  SEARCH_SETTLED,
  type SearchSettledIntegrationEvent,
} from '@shared-kernel/application/integration-events/search-settled.integration-event';
import {
  SEARCH_TERMS_CHANGED,
  type SearchTermsChangedIntegrationEvent,
} from '@shared-kernel/application/integration-events/search-terms-changed.integration-event';
import { mapping } from '@shared-kernel/application/ports/integration-event-mapper.port';

const settled = (
  event: SearchCandidatePicked | SearchPickDeclined | SearchEnded,
): SearchSettledIntegrationEvent => ({
  kind: SEARCH_SETTLED,
  searchId: event.searchId.value,
  workspaceId: event.workspaceId.value,
});

const pullRequestSettled = (
  event:
    | ConfigPullRequestMerged
    | ConfigPullRequestClosed
    | ConfigPullRequestFailed
    | ConfigPullRequestBlocked
    | ConfigPullRequestUnblocked
    | ConfigPullRequestReverted
    | CanaryEnded,
): ConfigPullRequestSettledIntegrationEvent => ({
  kind: CONFIG_PULL_REQUEST_SETTLED,
  pullRequestId: event.pullRequestId.value,
  workspaceId: event.workspaceId.value,
});

const termsChanged = (
  workspaceId: { readonly value: string },
  lineId: { readonly value: string } | null,
  stationId: { readonly value: string } | null,
): SearchTermsChangedIntegrationEvent => ({
  kind: SEARCH_TERMS_CHANGED,
  workspaceId: workspaceId.value,
  lineId: lineId?.value ?? null,
  stationId: stationId?.value ?? null,
});

export const REPLAYS_EVENT_MAPPERS = [
  mapping<StationCalibrationChanged>('station-calibration.changed', (event) =>
    termsChanged(event.workspaceId, event.lineId, event.stationId),
  ),
  // A set that grew or shrank may now hold out enough tasks, or too few. One that only took other runs in their place is no reason to ask again at once: each search asked for may trade runs of a full set, so the station's patterns would ask in turn without end.
  mapping<ReplaySetEntriesChanged>('replay-set.entries-changed', (event) =>
    event.sizeChanged === false
      ? null
      : termsChanged(
          event.workspaceId,
          event.lineId ?? null,
          event.stationId ?? null,
        ),
  ),
  mapping<SearchReplaysPlanned>('search.replays-planned', (event) =>
    termsChanged(event.workspaceId, event.lineId ?? null, null),
  ),
  mapping<CanaryStarted>('canary.started', (event) =>
    termsChanged(event.workspaceId, event.lineId, null),
  ),
  mapping<CanaryEnded>('canary.ended', (event) =>
    termsChanged(event.workspaceId, event.lineId, null),
  ),
  mapping<SearchCandidatePicked>('search.candidate-picked', settled),
  mapping<SearchPickDeclined>('search.pick-declined', settled),
  // A finished search picks next; only a search that stopped short has its result now.
  mapping<SearchEnded>('search.ended', (event) =>
    event.state === 'stopped' ? settled(event) : null,
  ),
  mapping<ConfigPullRequestMerged>(
    'config-pull-request.merged',
    pullRequestSettled,
  ),
  mapping<ConfigPullRequestClosed>(
    'config-pull-request.closed',
    pullRequestSettled,
  ),
  mapping<ConfigPullRequestFailed>(
    'config-pull-request.failed',
    pullRequestSettled,
  ),
  mapping<ConfigPullRequestBlocked>(
    'config-pull-request.blocked',
    pullRequestSettled,
  ),
  mapping<ConfigPullRequestUnblocked>(
    'config-pull-request.unblocked',
    pullRequestSettled,
  ),
  mapping<ConfigPullRequestReverted>(
    'config-pull-request.reverted',
    pullRequestSettled,
  ),
  mapping<ReplayLetGoOfSet>(
    'replay.let-go-of-set',
    (event): ReplayLetGoOfSetIntegrationEvent => ({
      kind: REPLAY_LET_GO_OF_SET,
      workspaceId: event.workspaceId.value,
      lineId: event.lineId.value,
      stationId: event.stationId.value,
    }),
  ),
  // A canary that passed, failed or ended before the pattern clearly went down is evidence for the pattern its search was asked for.
  mapping<CanaryEnded>('canary.ended', (event) =>
    event.state === 'passed' ||
    event.state === 'failed' ||
    event.because === 'pattern-unclear'
      ? pullRequestSettled(event)
      : null,
  ),
];
