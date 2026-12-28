import type { WorkspaceReaderPort } from '@identity/application/ports/workspace-reader.port';
import type { NotificationDto } from '@notifications/application/dto/notification.dto';
import type { InboxLinksPort } from '@notifications/application/ports/inbox-links.port';
import type { NotificationStreamPort } from '@notifications/application/ports/notification-stream.port';
import type { WebPushPort } from '@notifications/application/ports/web-push.port';
import { NotificationText } from '@notifications/application/services/notification-text';
import type { PushReceipts } from '@notifications/application/services/push-receipts.service';
import type { PushSubscription } from '@notifications/domain/aggregates/push-subscription.aggregate';
import { PushSubscriptionVersionConflictError } from '@notifications/domain/exceptions/push-subscription-version-conflict.error';
import type { PushSubscriptionRepository } from '@notifications/domain/repositories/push-subscription.repository';
import { ArrivalStanding } from '@notifications/domain/services/arrival-standing';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { nonEmpty } from '@shared-kernel/domain/non-empty';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { MemberInboxesPort } from '@work/application/ports/member-inboxes.port';

export interface ArrivedItem {
  readonly workspaceId: string;
  readonly personId: string;
  readonly itemId: string;
  readonly itemKind: 'task' | 'notice';
}

export class ArrivalDeliveries {
  constructor(
    private readonly stream: NotificationStreamPort,
    private readonly push: WebPushPort,
    private readonly subscriptions: PushSubscriptionRepository,
    private readonly receipts: PushReceipts,
    private readonly inboxes: MemberInboxesPort,
    private readonly workspaces: WorkspaceReaderPort,
    private readonly links: InboxLinksPort,
    private readonly logger: LoggerPort,
  ) {}

  async streamed(item: ArrivedItem): Promise<void> {
    const notification = await this.notificationOf(item);

    if (notification) {
      this.stream.publish(item.personId, notification);
    }
  }

  async pushed(item: ArrivedItem): Promise<void> {
    if (!nonEmpty(this.push.publicKey)) {
      return;
    }

    if ((await this.servedSubscriptionsOf(item.personId)).length === 0) {
      return;
    }

    const notification = await this.notificationOf(item);

    if (!notification) {
      return;
    }

    // Read again, since somebody else may have taken a browser over meanwhile.
    const subscriptions = await this.receipts.without(
      await this.servedSubscriptionsOf(item.personId),
    );
    const payload = JSON.stringify(notification);
    const outcomes = await Promise.allSettled(
      subscriptions.map((each) => this.pushedTo(each, payload, item.personId)),
    );
    const failures = outcomes.flatMap((each): unknown[] =>
      each.status === 'rejected' ? [each.reason] : [],
    );

    for (const failure of failures) {
      this.logger.warn(
        { personId: item.personId, err: failure },
        'A push to a browser failed',
      );
    }

    if (failures.length > 0) {
      await this.receipts.keep(
        subscriptions.filter((_, at) => outcomes[at]?.status === 'fulfilled'),
      );
      throw new AggregateError(failures, 'Pushes to some browsers failed');
    }
  }

  private async servedSubscriptionsOf(
    personId: string,
  ): Promise<PushSubscription[]> {
    const subscriptions = await this.subscriptions.ofPerson(
      UserId.of(personId),
    );
    const unserved = subscriptions.filter((each) => !each.endpoint.isServed);

    for (const each of unserved) {
      this.logger.info(
        { personId },
        'A push subscription is at a push service Spotlight no longer uses',
      );
      await this.forgotten(each);
    }

    return subscriptions.filter((each) => each.endpoint.isServed);
  }

  private async forgotten(subscription: PushSubscription): Promise<void> {
    await this.subscriptions.remove(subscription).catch((error: unknown) => {
      if (!(error instanceof PushSubscriptionVersionConflictError)) {
        throw error;
      }
    });
  }

  private async pushedTo(
    subscription: PushSubscription,
    payload: string,
    personId: string,
  ): Promise<void> {
    const outcome = await this.push.send(
      {
        endpoint: subscription.endpoint.url,
        p256dh: subscription.keys.p256dh,
        auth: subscription.keys.auth,
      },
      payload,
    );

    if (outcome === 'refused') {
      this.logger.error(
        { personId },
        'A push service refused a notification. Check the VAPID settings.',
      );
      return;
    }

    if (outcome === 'gone') {
      this.logger.info({ personId }, 'A push subscription is gone');
      await this.forgotten(subscription);
    }
  }

  private async notificationOf(
    item: ArrivedItem,
  ): Promise<NotificationDto | null> {
    // What it says now, not when it arrived: a title may have been corrected since.
    const inboxed = await this.inboxes.itemOf({
      workspaceId: item.workspaceId,
      personId: item.personId,
      kind: item.itemKind,
      id: item.itemId,
    });

    if (!inboxed || !ArrivalStanding.goesOut(inboxed)) {
      return null;
    }

    const slug = await this.workspaces.slugOf(WorkspaceId.of(item.workspaceId));

    if (!nonEmpty(slug)) {
      return null;
    }

    const text = NotificationText.of(inboxed.title, inboxed.summary);

    return {
      id: item.itemId,
      kind: item.itemKind,
      title: text.title,
      body: text.body,
      path: this.links.pathTo(slug, item.itemKind, item.itemId),
      at: inboxed.askedAt.toISOString(),
    };
  }
}
