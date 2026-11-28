import type { AdviseWorseConfigChanges } from '@insights/application/services/advise-worse-config-changes.service';
import type { CommentConfigChangeOutcomes } from '@insights/application/services/comment-config-change-outcomes.service';
import type { ConfigChangeOutcomes } from '@insights/application/services/config-change-outcomes.service';
import type { ConfigChangeOutcomeConcluded } from '@insights/domain/events/config-change-outcome-concluded.event';
import type { ConfigChangeOutcomeOpened } from '@insights/domain/events/config-change-outcome-opened.event';
import type { PullRequestRecordClosed } from '@insights/domain/events/pull-request-record-closed.event';
import type { RunOutcomeChanged } from '@insights/domain/events/run-outcome-changed.event';
import type { RunRecordEnded } from '@insights/domain/events/run-record-ended.event';
import {
  type DomainEventSubscriber,
  subscribing,
} from '@shared-kernel/application/ports/domain-event-subscriber.port';

export interface ConfigChangeOutcomeHandlers {
  readonly measuring: ConfigChangeOutcomes;
  readonly commenting: CommentConfigChangeOutcomes;
  readonly advising: AdviseWorseConfigChanges;
}

export const configChangeOutcomeSubscribers = (
  handlers: ConfigChangeOutcomeHandlers,
): readonly DomainEventSubscriber[] => [
  subscribing<RunRecordEnded>(
    'insights.measure-config-change-after-run-ended',
    ['run-record.ended'],
    (event) => handlers.measuring.runEnded(event),
  ),
  subscribing<RunOutcomeChanged>(
    'insights.measure-config-change-after-run-outcome-changed',
    ['run-record.outcome-changed'],
    (event) => handlers.measuring.outcomeChanged(event),
  ),
  subscribing<PullRequestRecordClosed>(
    'insights.measure-config-change-after-closed-pull-request',
    ['pull-request-record.closed'],
    (event) => handlers.measuring.pullRequestClosed(event),
  ),
  subscribing<ConfigChangeOutcomeConcluded>(
    'insights.comment-config-change-outcome-on-pull-request',
    ['config-change-outcome.concluded'],
    (event) => handlers.commenting.concluded(event),
  ),
  subscribing<ConfigChangeOutcomeConcluded>(
    'insights.advise-team-of-worse-config-change',
    ['config-change-outcome.concluded'],
    (event) => handlers.advising.concluded(event),
  ),
  subscribing<ConfigChangeOutcomeOpened>(
    'insights.resolve-worse-config-change-advice-of-previous-config',
    ['config-change-outcome.opened'],
    (event) => handlers.advising.opened(event),
  ),
];
