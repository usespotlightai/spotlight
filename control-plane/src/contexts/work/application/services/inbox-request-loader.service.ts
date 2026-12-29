import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type { LineMapsPort } from '@work/application/ports/line-maps.port';
import type { WorkAccess } from '@work/application/services/work-access.service';
import { InboxRequest } from '@work/domain/aggregates/inbox-request.aggregate';
import { UnknownInboxRequestError } from '@work/domain/exceptions/unknown-inbox-request.error';
import type { InboxRequestRepository } from '@work/domain/repositories/inbox-request.repository';
import type { TaskRepository } from '@work/domain/repositories/task.repository';
import type { ConversationViewer } from '@work/domain/services/conversation-audience';
import { InboxRequestId } from '@work/domain/value-objects/inbox-request-id.vo';

interface SeenInboxRequest {
  readonly inboxRequest: InboxRequest;
  readonly viewer: ConversationViewer;
}

export class InboxRequestLoader {
  constructor(
    private readonly inboxRequests: InboxRequestRepository,
    private readonly tasks: TaskRepository,
    private readonly lines: LineMapsPort,
    private readonly access: WorkAccess,
  ) {}

  async putTo(inboxRequestId: string, them: string): Promise<InboxRequest> {
    const { inboxRequest, viewer } = await this.seen(inboxRequestId, them);

    InboxRequest.assertActedOnBy(
      viewer.team,
      () => new UnknownInboxRequestError(inboxRequestId),
    );

    return inboxRequest;
  }

  async seenBy(inboxRequestId: string, them: string): Promise<InboxRequest> {
    return (await this.seen(inboxRequestId, them)).inboxRequest;
  }

  private async seen(
    inboxRequestId: string,
    them: string,
  ): Promise<SeenInboxRequest> {
    const inboxRequest = await this.inboxRequests.find(
      InboxRequestId.of(inboxRequestId),
    );
    const task = inboxRequest
      ? await this.tasks.find(inboxRequest.taskId)
      : null;
    const line = task ? await this.lines.findByStation(task.stationId) : null;
    const viewer = line
      ? await this.access.viewerOn(line.teamId, UserId.of(them))
      : null;

    if (
      !inboxRequest ||
      !task ||
      !viewer ||
      !InboxRequest.visibleTo({
        form: inboxRequest.form,
        viewer: viewer.person,
        assignee: task.assignee,
        team: viewer.team,
        actors: viewer.actors,
      })
    ) {
      throw new UnknownInboxRequestError(inboxRequestId);
    }

    return { inboxRequest, viewer };
  }
}
