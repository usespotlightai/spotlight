import type { WorkspaceReaderPort } from '@identity/application/ports/workspace-reader.port';
import type { NotificationDto } from '@notifications/application/dto/notification.dto';
import type { NotificationStreamPort } from '@notifications/application/ports/notification-stream.port';
import type { WebPushPort } from '@notifications/application/ports/web-push.port';
import {
  ArrivalDeliveries,
  type ArrivedItem,
} from '@notifications/application/services/arrival-deliveries.service';
import { PushReceipts } from '@notifications/application/services/push-receipts.service';
import { PushSubscription } from '@notifications/domain/aggregates/push-subscription.aggregate';
import type { PushSubscriptionRepository } from '@notifications/domain/repositories/push-subscription.repository';
import { PushEndpoint } from '@notifications/domain/value-objects/push-endpoint.vo';
import { PushKeys } from '@notifications/domain/value-objects/push-keys.vo';
import {
  EveryScope,
  InMemoryEffects,
} from '@shared-kernel/application/ports/effects.fake-spec';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import type {
  MemberInboxesPort,
  MemberInboxItem,
} from '@work/application/ports/member-inboxes.port';
import { describe, expect, it, vi } from 'vitest';

const ITEM: ArrivedItem = {
  workspaceId: 'ws_1',
  personId: 'user_1',
  itemId: 'task_1:0',
  itemKind: 'task',
};
const INBOXED = {
  teamId: 'team_1',
  title: 'Which database?',
  summary: 'Postgres or SQLite\nfor the cache?',
  unread: true,
  seenByThem: false,
  waitsForThem: true,
  openedAt: null,
  askedAt: new Date('2026-11-08T09:00:00.000Z'),
  toldAt: new Date('2026-11-08T10:00:00.000Z'),
  movedAt: new Date('2026-11-08T10:00:00.000Z'),
  standsIn: false,
};

const subscriptionAt = (endpoint: string) =>
  PushSubscription.create({
    endpoint: PushEndpoint.rehydrate(endpoint),
    person: UserId.of('user_1'),
    keys: PushKeys.of({ p256dh: 'a'.repeat(87), auth: 'b'.repeat(22) }),
    at: new Date('2026-11-08T09:00:00.000Z'),
  });

const deliveriesWith = (input: {
  publicKey?: string | null;
  outcome?: 'delivered' | 'gone';
  subscriptions?: PushSubscription[];
  takenOverMeanwhile?: boolean;
  inboxed?: Partial<MemberInboxItem> | null;
  effects?: InMemoryEffects;
}) => {
  const published: { personId: string; notification: NotificationDto }[] = [];
  const stream: NotificationStreamPort = {
    publish: (personId, notification) =>
      published.push({ personId, notification }),
  };
  const seenBy = (personId: string): NotificationDto[] =>
    published
      .filter((each) => each.personId === personId)
      .map((each) => each.notification);
  const send = vi.fn<WebPushPort['send']>(
    async () => input.outcome ?? 'delivered',
  );
  const remove = vi.fn(async () => {});
  const push: WebPushPort = {
    publicKey: input.publicKey === undefined ? 'key' : input.publicKey,
    send,
  };
  let isLookedUp = false;
  const subscriptions = partial<PushSubscriptionRepository>({
    ofPerson: async () =>
      input.takenOverMeanwhile && isLookedUp ? [] : (input.subscriptions ?? []),
    remove,
  });
  const workspaces = partial<WorkspaceReaderPort>({
    slugOf: async () => 'acme',
  });
  const inboxes = partial<MemberInboxesPort>({
    itemOf: async ({ kind, id }) => {
      isLookedUp = true;

      return input.inboxed === null
        ? null
        : { ...INBOXED, kind, id, ...input.inboxed };
    },
  });
  const logger = partial<LoggerPort>({
    info: () => {},
    warn: () => {},
    error: () => {},
  });

  return {
    deliveries: new ArrivalDeliveries(
      stream,
      push,
      subscriptions,
      new PushReceipts(
        input.effects ?? new InMemoryEffects(),
        new EveryScope(),
      ),
      inboxes,
      workspaces,
      { pathTo: (slug, kind, id) => `/${slug}/${kind}/${id}` },
      logger,
    ),
    seenBy,
    send,
    remove,
  };
};

describe('ArrivalDeliveries', () => {
  it('streams the item to the person with a link to it in their inbox', async () => {
    const { deliveries, seenBy } = deliveriesWith({});

    await deliveries.streamed(ITEM);

    expect(seenBy('user_1')).toEqual([
      {
        id: 'task_1:0',
        kind: 'task',
        title: 'Which database?',
        body: 'Postgres or SQLite for the cache?',
        path: '/acme/task/task_1:0',
        at: '2026-11-08T10:00:00.000Z',
      },
    ]);
  });

  it('links a notice as a notice', async () => {
    const { deliveries, seenBy } = deliveriesWith({});

    await deliveries.streamed({ ...ITEM, itemKind: 'notice', itemId: 'ntc_1' });

    expect(seenBy('user_1')[0]?.path).toBe('/acme/notice/ntc_1');
  });

  it('pushes to each browser of the person', async () => {
    const { deliveries, send } = deliveriesWith({
      subscriptions: [
        subscriptionAt('https://fcm.googleapis.com/fcm/send/one'),
        subscriptionAt('https://web.push.apple.com/two'),
      ],
    });

    await deliveries.pushed(ITEM);

    expect(send.mock.calls.map(([target]) => target.endpoint)).toEqual([
      'https://fcm.googleapis.com/fcm/send/one',
      'https://web.push.apple.com/two',
    ]);
  });

  it('forgets a browser at a push service Spotlight no longer uses and pushes to the others', async () => {
    const retired = subscriptionAt('https://push.retired.example/one');
    const { deliveries, send, remove } = deliveriesWith({
      subscriptions: [
        retired,
        subscriptionAt('https://web.push.apple.com/two'),
      ],
    });

    await deliveries.pushed(ITEM);

    expect(send.mock.calls.map(([target]) => target.endpoint)).toEqual([
      'https://web.push.apple.com/two',
    ]);
    expect(remove).toHaveBeenCalledWith(retired);
  });

  it('forgets a browser whose push service says the subscription is gone', async () => {
    const gone = subscriptionAt('https://fcm.googleapis.com/fcm/send/one');
    const { deliveries, remove } = deliveriesWith({
      outcome: 'gone',
      subscriptions: [gone],
    });

    await deliveries.pushed(ITEM);

    expect(remove).toHaveBeenCalledWith(gone);
  });

  it('pushes to the other browsers when one push service fails, then fails to be tried again', async () => {
    const { deliveries, send } = deliveriesWith({
      subscriptions: [
        subscriptionAt('https://fcm.googleapis.com/fcm/send/one'),
        subscriptionAt('https://web.push.apple.com/two'),
      ],
    });
    send.mockRejectedValueOnce(new Error('The push service answered 503'));

    await expect(deliveries.pushed(ITEM)).rejects.toThrow(
      'Pushes to some browsers failed',
    );
    expect(send).toHaveBeenCalledTimes(2);
  });

  it('pushes nothing when this Spotlight has no VAPID key', async () => {
    const { deliveries, send } = deliveriesWith({
      publicKey: null,
      subscriptions: [
        subscriptionAt('https://fcm.googleapis.com/fcm/send/one'),
      ],
    });

    await deliveries.pushed(ITEM);

    expect(send).not.toHaveBeenCalled();
  });

  it.each([
    ['is not in their inbox any more', null],
    ['was read by the person', { unread: false, seenByThem: true }],
    ['is answered', { waitsForThem: false }],
  ])(
    'says nothing, and tries nothing again, when the item %s',
    async (_, inboxed) => {
      const { deliveries, seenBy, send } = deliveriesWith({
        inboxed,
        subscriptions: [
          subscriptionAt('https://fcm.googleapis.com/fcm/send/one'),
        ],
      });
      send.mockRejectedValue(new Error('The push service answered 503'));

      await deliveries.streamed(ITEM);
      await deliveries.pushed(ITEM);

      expect(seenBy('user_1')).toEqual([]);
      expect(send).not.toHaveBeenCalled();
    },
  );

  it('still tells of a question that somebody else read', async () => {
    const { deliveries, seenBy } = deliveriesWith({
      inboxed: { unread: false },
    });

    await deliveries.streamed(ITEM);

    expect(seenBy('user_1')).toHaveLength(1);
  });

  it('pushes nothing to a browser that somebody else takes over while Spotlight looks up the item', async () => {
    const { deliveries, send } = deliveriesWith({
      takenOverMeanwhile: true,
      subscriptions: [
        subscriptionAt('https://fcm.googleapis.com/fcm/send/one'),
      ],
    });

    await deliveries.pushed(ITEM);

    expect(send).not.toHaveBeenCalled();
  });

  it('does not push again to a browser when its server stopped as it noted that it has it', async () => {
    const effects = new InMemoryEffects();
    vi.spyOn(effects, 'settle').mockRejectedValue(new Error('It stopped'));
    const { deliveries, send } = deliveriesWith({
      effects,
      subscriptions: [
        subscriptionAt('https://fcm.googleapis.com/fcm/send/one'),
        subscriptionAt('https://web.push.apple.com/two'),
      ],
    });
    send.mockRejectedValueOnce(new Error('The push service answered 503'));

    await expect(deliveries.pushed(ITEM)).rejects.toThrow('It stopped');
    await deliveries.pushed(ITEM);

    expect(
      send.mock.calls.map(([{ endpoint }]) => endpoint.split('/').pop()),
    ).toEqual(['one', 'two', 'one']);
  });

  it('tries again only the browsers that did not get it', async () => {
    const { deliveries, send } = deliveriesWith({
      subscriptions: [
        subscriptionAt('https://fcm.googleapis.com/fcm/send/one'),
        subscriptionAt('https://web.push.apple.com/two'),
        subscriptionAt('https://web.push.apple.com/three'),
      ],
    });
    const failingAt =
      (...failing: string[]): WebPushPort['send'] =>
      async ({ endpoint }) => {
        if (failing.some((each) => endpoint.endsWith(each))) {
          throw new Error('The push service answered 503');
        }

        return 'delivered';
      };
    const tried = async (sending: WebPushPort['send']) => {
      send.mockClear();
      send.mockImplementation(sending);
      await deliveries.pushed(ITEM).catch(() => undefined);

      return send.mock.calls.map(([{ endpoint }]) => endpoint.split('/').pop());
    };

    expect(await tried(failingAt('two', 'three'))).toEqual([
      'one',
      'two',
      'three',
    ]);
    expect(await tried(failingAt('three'))).toEqual(['two', 'three']);
    expect(await tried(failingAt())).toEqual(['three']);
  });
});
