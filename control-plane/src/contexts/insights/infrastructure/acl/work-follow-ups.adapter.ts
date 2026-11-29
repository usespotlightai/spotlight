import type { FollowUpsPort } from '@insights/application/ports/follow-ups.port';
import type { FollowUpSpan } from '@insights/domain/services/measured-runs';
import type { TaskMessagesPort } from '@work/application/ports/task-messages.port';

export class WorkFollowUps implements FollowUpsPort {
  constructor(private readonly messages: TaskMessagesPort) {}

  countedIn(spans: readonly FollowUpSpan[]): Promise<readonly number[]> {
    return this.messages.personMessagesIn(
      spans.map((each) => ({
        taskId: each.taskId.value,
        after: each.after,
        before: each.before,
      })),
    );
  }
}
