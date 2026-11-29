import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { IdGeneratorPort } from '@shared-kernel/application/ports/id-generator.port';
import type { TransactionPort } from '@shared-kernel/application/ports/transaction.port';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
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
  'judge-disagreement': 'judge-disagreement',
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

  create(input: AskedInboxRequest): Promise<void> {
    return this.asked(input, (existing, asks) => existing.stillAsks(asks));
  }

  askAgain(input: AskedInboxRequest): Promise<void> {
    return this.asked(input, (existing, asks) =>
      existing.asksAgain(asks, this.clock.now()),
    );
  }

  private asked(
    input: AskedInboxRequest,
    change: (existing: InboxRequest, asks: InboxRequestAsks) => InboxRequest,
  ): Promise<void> {
    const inboxRequest = {
      ...input,
      about: InboxRequestSubject.of(input.about),
      asks:
        input.asks === undefined
          ? InboxRequestAsks.ONE
          : InboxRequestAsks.of(input.asks),
    };

    return this.transaction.inTransaction(async () => {
      const existing = await this.inboxRequests.about(
        inboxRequest.taskId,
        FORMS[inboxRequest.form],
        inboxRequest.about,
      );

      if (existing) {
        await this.changed(existing, change(existing, inboxRequest.asks));
        return;
      }

      const task = await this.tasks.find(inboxRequest.taskId);

      if (!task) {
        return;
      }

      await this.inboxRequests.add(
        InboxRequest.create({
          id: InboxRequestId.of(this.ids.generate()),
          workspaceId: task.workspaceId,
          taskId: task.id,
          form: FORMS[inboxRequest.form],
          about: inboxRequest.about,
          asks: inboxRequest.asks,
          askedOf: nonEmpty(input.askedOf) ? UserId.of(input.askedOf) : null,
          now: this.clock.now(),
        }),
      );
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
            askedOf: null,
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

  resolve(input: AskedInboxRequest): Promise<void> {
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
            askedOf: nonEmpty(input.askedOf) ? UserId.of(input.askedOf) : null,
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
