import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { IdGeneratorPort } from '@shared-kernel/application/ports/id-generator.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import type {
  AskedInboxRequest,
  InboxRequestFormName,
  InboxRequestOf,
  InboxRequestsPort,
} from '@work/application/ports/inbox-requests.port';
import { InboxRequest } from '@work/domain/aggregates/inbox-request.aggregate';
import type { InboxRequestRepository } from '@work/domain/repositories/inbox-request.repository';
import type { TaskRepository } from '@work/domain/repositories/task.repository';
import { InboxRequestAsks } from '@work/domain/value-objects/inbox-request-asks.vo';
import type { InboxRequestForm } from '@work/domain/value-objects/inbox-request-form';
import { InboxRequestId } from '@work/domain/value-objects/inbox-request-id.vo';
import { InboxRequestSubject } from '@work/domain/value-objects/inbox-request-subject.vo';

const FORMS: Readonly<Record<InboxRequestFormName, InboxRequestForm>> = {
  memories: 'memories',
  alert: 'alert',
  'task-proposals': 'task-proposals',
};

export class InboxRequests implements InboxRequestsPort {
  constructor(
    private readonly inboxRequests: InboxRequestRepository,
    private readonly tasks: TaskRepository,
    private readonly transaction: TransactionPort,
    private readonly ids: IdGeneratorPort,
    private readonly clock: ClockPort,
  ) {}

  create(input: InboxRequestOf): Promise<void> {
    const inboxRequest = {
      ...input,
      about: InboxRequestSubject.of(input.about),
    };

    return this.transaction.inTransaction(async () => {
      const task = await this.tasks.find(inboxRequest.taskId);

      if (
        !task ||
        (await this.inboxRequests.about(
          inboxRequest.taskId,
          FORMS[inboxRequest.form],
          inboxRequest.about,
        ))
      ) {
        return;
      }

      await this.inboxRequests.add(
        InboxRequest.create({
          id: InboxRequestId.of(this.ids.generate()),
          workspaceId: task.workspaceId,
          taskId: task.id,
          form: FORMS[inboxRequest.form],
          about: inboxRequest.about,
          now: this.clock.now(),
        }),
      );
    });
  }

  askAgain(input: AskedInboxRequest): Promise<void> {
    const about = InboxRequestSubject.of(input.about);
    const asks = InboxRequestAsks.of(input.asks);

    return this.transaction.inTransaction(async () => {
      const existing = await this.inboxRequests.about(
        input.taskId,
        FORMS[input.form],
        about,
      );

      if (existing) {
        await this.changed(
          existing,
          existing.asksAgain(asks, input.newestAt, this.clock.now()),
        );
        return;
      }

      const task = await this.tasks.find(input.taskId);

      if (task) {
        await this.inboxRequests.add(
          InboxRequest.create({
            id: InboxRequestId.of(this.ids.generate()),
            workspaceId: task.workspaceId,
            taskId: task.id,
            form: FORMS[input.form],
            about,
            asks,
            newestAt: input.newestAt,
            now: this.clock.now(),
          }),
        );
      }
    });
  }

  reopen(input: InboxRequestOf): Promise<void> {
    const inboxRequest = {
      ...input,
      about: InboxRequestSubject.of(input.about),
    };

    return this.transaction.inTransaction(async () => {
      const existing = await this.inboxRequests.about(
        inboxRequest.taskId,
        FORMS[inboxRequest.form],
        inboxRequest.about,
      );

      if (existing) {
        await this.changed(existing, existing.reopen(this.clock.now()));
        return;
      }

      const task = await this.tasks.find(inboxRequest.taskId);

      if (task) {
        await this.inboxRequests.add(
          InboxRequest.create({
            id: InboxRequestId.of(this.ids.generate()),
            workspaceId: task.workspaceId,
            taskId: task.id,
            form: FORMS[inboxRequest.form],
            about: inboxRequest.about,
            now: this.clock.now(),
          }),
        );
      }
    });
  }

  async idOf(input: InboxRequestOf): Promise<string | null> {
    const existing = await this.inboxRequests.about(
      input.taskId,
      FORMS[input.form],
      InboxRequestSubject.of(input.about),
    );

    return existing?.id.value ?? null;
  }

  resolve(input: InboxRequestOf): Promise<void> {
    const inboxRequest = {
      ...input,
      about: InboxRequestSubject.of(input.about),
    };

    return this.transaction.inTransaction(async () => {
      const existing = await this.inboxRequests.about(
        inboxRequest.taskId,
        FORMS[inboxRequest.form],
        inboxRequest.about,
      );

      if (existing) {
        await this.changed(existing, existing.resolve(this.clock.now()));
        return;
      }

      const task = await this.tasks.find(inboxRequest.taskId);

      if (task) {
        const now = this.clock.now();

        await this.inboxRequests.add(
          InboxRequest.create({
            id: InboxRequestId.of(this.ids.generate()),
            workspaceId: task.workspaceId,
            taskId: task.id,
            form: FORMS[inboxRequest.form],
            about: inboxRequest.about,
            now,
          }).resolve(now),
        );
      }
    });
  }

  async settle(input: InboxRequestOf): Promise<void> {
    const existing = await this.inboxRequests.about(
      input.taskId,
      FORMS[input.form],
      InboxRequestSubject.of(input.about),
    );

    if (existing) {
      await this.changed(existing, existing.settled(this.clock.now()));
    }
  }

  private async changed(
    existing: InboxRequest,
    next: InboxRequest,
  ): Promise<void> {
    if (next !== existing) {
      await this.inboxRequests.save(next);
    }
  }
}
