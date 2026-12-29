import type { BindableTaskEvent } from '@work/application/contracts/bindable-task-events.contract';
import { HappenedMapper } from '@work/application/mappers/happened.mapper';
import type { InboxRequestFormName } from '@work/application/ports/inbox-requests.port';
import type {
  AgentWordsDto,
  TaskNoticesPort,
} from '@work/application/ports/task-notices.port';
import type { IntegrationTaskViews } from '@work/application/services/integration-task-views.service';
import type { InboxRequest } from '@work/domain/aggregates/inbox-request.aggregate';
import type { Task } from '@work/domain/aggregates/task.aggregate';
import type { InboxRequestForm } from '@work/domain/value-objects/inbox-request-form';
import type { Mark } from '@work/domain/value-objects/mark.vo';

const FORMS: Readonly<Record<InboxRequestForm, InboxRequestFormName>> = {
  memories: 'memories',
  alert: 'alert',
  'task-proposals': 'task-proposals',
};

export interface OutboundTaskNotifier {
  notify(
    task: Task,
    event: BindableTaskEvent,
    said: AgentWordsDto | null,
  ): Promise<readonly Mark[]>;

  notifyRequest(task: Task, request: InboxRequest): Promise<readonly Mark[]>;
}

export class OutsideTaskNotices implements OutboundTaskNotifier {
  constructor(
    private readonly taskViews: IntegrationTaskViews,
    private readonly notices: TaskNoticesPort,
  ) {}

  async notify(
    task: Task,
    event: BindableTaskEvent,
    said: AgentWordsDto | null,
  ): Promise<readonly Mark[]> {
    const view = await this.taskViews.of(task);

    return view
      ? (await this.notices.notify(view, event, said)).map((each) =>
          HappenedMapper.markOf(each),
        )
      : [];
  }

  async notifyRequest(
    task: Task,
    request: InboxRequest,
  ): Promise<readonly Mark[]> {
    const view = await this.taskViews.of(task);

    return view
      ? (
          await this.notices.notifyRequest(view, {
            id: request.id.value,
            form: FORMS[request.form],
          })
        ).map((each) => HappenedMapper.markOf(each))
      : [];
  }
}
