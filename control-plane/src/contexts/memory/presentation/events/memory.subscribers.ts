import type { MemoryReactions } from '@memory/application/events/handlers/memory-reactions.handler';
import type { DeleteMemoryProposalSet } from '@memory/application/services/delete-memory-proposal-set.service';
import type { DeleteTeamMemories } from '@memory/application/services/delete-team-memories.service';
import type { RecordRunMemoryUses } from '@memory/application/services/record-run-memory-uses.service';
import type { MemoryReviewRequested } from '@memory/domain/events/memory-review-requested.event';
import type { MemoryReviewResolved } from '@memory/domain/events/memory-review-resolved.event';
import type { MemorySetCreated } from '@memory/domain/events/memory-set-created.event';
import type { MemorySetDeleted } from '@memory/domain/events/memory-set-deleted.event';
import type { MemorySetUpdated } from '@memory/domain/events/memory-set-updated.event';
import {
  DISPATCH_BRIEFED,
  type DispatchBriefedIntegrationEvent,
} from '@shared-kernel/application/integration-events/dispatch-briefed.integration-event';
import {
  DISPATCH_ENDED,
  type DispatchEndedIntegrationEvent,
} from '@shared-kernel/application/integration-events/dispatch-ended.integration-event';
import {
  PULL_REQUEST_CLOSED,
  type PullRequestClosedIntegrationEvent,
} from '@shared-kernel/application/integration-events/pull-request-closed.integration-event';
import {
  TASK_DELETED,
  type TaskDeletedIntegrationEvent,
} from '@shared-kernel/application/integration-events/task-deleted.integration-event';
import {
  TEAM_DELETED,
  type TeamDeletedIntegrationEvent,
} from '@shared-kernel/application/integration-events/team-deleted.integration-event';
import {
  type DomainEventSubscriber,
  subscribing,
} from '@shared-kernel/application/ports/domain-event-subscriber.port';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export const memorySubscribers = (
  deleting: DeleteMemoryProposalSet,
  deletingMemories: DeleteTeamMemories,
  reactions: MemoryReactions,
  recording: RecordRunMemoryUses,
): readonly DomainEventSubscriber[] => [
  subscribing<DispatchBriefedIntegrationEvent>(
    'memory.record-briefed-memories',
    [DISPATCH_BRIEFED],
    (event) =>
      recording.runBriefed(
        {
          id: RunId.of(event.runId),
          workspaceId: WorkspaceId.of(event.workspaceId),
          taskId: nonEmpty(event.taskId) ? TaskId.of(event.taskId) : null,
        },
        event.memories,
        event.driver === 'person',
      ),
  ),
  subscribing<MemoryReviewRequested>(
    'memory.create-review',
    ['memory-proposal-set.review-requested'],
    (event) => reactions.onReviewRequested(event),
  ),
  subscribing<MemoryReviewResolved>(
    'memory.resolve-review',
    ['memory-proposal-set.review-resolved'],
    (event) => reactions.onReviewResolved(event),
  ),
  subscribing<MemorySetCreated | MemorySetUpdated>(
    'memory.settle-proposals-an-apply-brought-in',
    ['memory-set.created', 'memory-set.updated'],
    (event) =>
      reactions.onApplied({
        id: event.id,
        stood: event.stood,
        gone: event.gone,
      }),
  ),
  subscribing<MemorySetCreated | MemorySetUpdated | MemorySetDeleted>(
    'memory.redraft-proposals-a-new-folder-may-take',
    ['memory-set.created', 'memory-set.updated', 'memory-set.deleted'],
    (event) => reactions.onFoldersChanged(event.teamId),
  ),
  subscribing<MemorySetDeleted>(
    'memory.settle-retirements-of-deleted-memory-set',
    ['memory-set.deleted'],
    (event) =>
      reactions.onApplied({ id: event.id, stood: [], gone: event.gone }),
  ),
  subscribing<PullRequestClosedIntegrationEvent>(
    'memory.settle-closed-memory-pull-requests',
    [PULL_REQUEST_CLOSED],
    (event) =>
      reactions.onPullRequestClosed({
        pullRequest: event.pullRequest,
        merged: event.merged,
        closedAt: event.closedAt,
      }),
  ),
  subscribing<DispatchEndedIntegrationEvent>(
    'memory.record-memories-read',
    [DISPATCH_ENDED],
    (event) =>
      recording.runEnded(
        {
          id: RunId.of(event.runId),
          workspaceId: WorkspaceId.of(event.workspaceId),
          taskId: nonEmpty(event.taskId) ? TaskId.of(event.taskId) : null,
        },
        event.driver === 'person',
      ),
  ),
  subscribing<TaskDeletedIntegrationEvent>(
    'memory.delete-proposals-of-deleted-task',
    [TASK_DELETED],
    (event) => deleting.deleteForTask(TaskId.of(event.taskId)),
  ),
  subscribing<TeamDeletedIntegrationEvent>(
    'memory.delete-memories-of-deleted-team',
    [TEAM_DELETED],
    (event) => deletingMemories.deleteForTeam(TeamId.of(event.teamId)),
  ),
];
