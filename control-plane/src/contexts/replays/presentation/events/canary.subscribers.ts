import type { ConcludeCanaries } from '@replays/application/services/conclude-canaries.service';
import type { ReadCanaries } from '@replays/application/services/read-canaries.service';
import type { SearchSchedules } from '@replays/application/services/search-schedules.service';
import type { StartProposedCanaries } from '@replays/application/services/start-proposed-canaries.service';
import type { CanaryEnded } from '@replays/domain/events/canary-ended.event';
import type { CanaryStarted } from '@replays/domain/events/canary-started.event';
import type { ConfigPullRequestClosed } from '@replays/domain/events/config-pull-request-closed.event';
import type { ConfigPullRequestMerged } from '@replays/domain/events/config-pull-request-merged.event';
import type { ConfigPullRequestOpened } from '@replays/domain/events/config-pull-request-opened.event';
import type { ConfigPullRequestReverted } from '@replays/domain/events/config-pull-request-reverted.event';
import {
  LINE_CHANGED,
  type LineChangedIntegrationEvent,
} from '@shared-kernel/application/integration-events/line-changed.integration-event';
import {
  REVIEW_SUBMITTED,
  type ReviewSubmittedIntegrationEvent,
} from '@shared-kernel/application/integration-events/review-submitted.integration-event';
import {
  TEAM_DELETED,
  type TeamDeletedIntegrationEvent,
} from '@shared-kernel/application/integration-events/team-deleted.integration-event';
import {
  type DomainEventSubscriber,
  subscribing,
} from '@shared-kernel/application/ports/domain-event-subscriber.port';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const canarySubscribers = (
  concluding: ConcludeCanaries,
  schedules: SearchSchedules,
  proposed: StartProposedCanaries,
  reading: ReadCanaries,
): readonly DomainEventSubscriber[] => [
  subscribing<ConfigPullRequestOpened>(
    'replays.start-canary-of-change-proposed-for-one',
    ['config-pull-request.opened'],
    (event) => proposed.pullRequestOpened(event),
    { callsOut: true },
  ),
  subscribing<ConfigPullRequestReverted>(
    'replays.remember-reverted-config-rejected',
    ['config-pull-request.reverted'],
    (event) => schedules.reverted(event),
  ),
  subscribing<CanaryStarted>(
    'replays.announce-started-canary',
    ['canary.started'],
    (event) => concluding.started(event),
  ),
  subscribing<CanaryStarted>(
    'replays.stop-canary-started-on-changed-live-config',
    ['canary.started'],
    (event) => reading.started(event.canaryId),
    { callsOut: true },
  ),
  subscribing<CanaryEnded>(
    'replays.conclude-ended-canary',
    ['canary.ended'],
    (event) => concluding.ended(event),
    { callsOut: true },
  ),
  subscribing<ConfigPullRequestMerged>(
    'replays.end-canary-of-merged-config-pull-request',
    ['config-pull-request.merged'],
    (event) => concluding.pullRequestEnded(event.pullRequestId, true),
  ),
  subscribing<ConfigPullRequestClosed>(
    'replays.end-canary-of-closed-config-pull-request',
    ['config-pull-request.closed'],
    (event) => concluding.pullRequestEnded(event.pullRequestId, false),
  ),
  subscribing<LineChangedIntegrationEvent>(
    'replays.stop-canary-of-changed-live-config',
    [LINE_CHANGED],
    (event) => reading.lineChanged(LineId.of(event.lineId)),
    { callsOut: true },
  ),
  subscribing<ReviewSubmittedIntegrationEvent>(
    'replays.start-canary-of-approved-config-pull-request',
    [REVIEW_SUBMITTED],
    async (event) => {
      if (event.state !== 'approved') {
        return;
      }

      await concluding.reviewApproved({
        workspaceId: WorkspaceId.of(event.workspaceId),
        pullRequest: PullRequestUrl.of(event.pullRequest),
        login: event.login,
        byBot: event.byBot,
        outside: event.outside,
      });
    },
    { callsOut: true },
  ),
  subscribing<TeamDeletedIntegrationEvent>(
    'replays.delete-canaries-of-deleted-team',
    [TEAM_DELETED],
    (event) => concluding.ofTeam(TeamId.of(event.teamId)),
    { callsOut: true },
  ),
];
