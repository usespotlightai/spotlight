import type { PushSubscription } from '@notifications/domain/aggregates/push-subscription.aggregate';
import type { EffectScopePort } from '@shared-kernel/application/ports/effect-scope.port';
import type {
  Effect,
  EffectsPort,
} from '@shared-kernel/application/ports/effects.port';

const receiptIn = (scope: string, { endpoint }: PushSubscription): Effect => ({
  scope,
  key: null,
  request: { push: endpoint.url },
});

// Which browsers one delivery of a notice is done with, so that its next try leaves them out.
export class PushReceipts {
  constructor(
    private readonly effects: EffectsPort,
    private readonly scope: EffectScopePort,
  ) {}

  async without(
    subscriptions: readonly PushSubscription[],
  ): Promise<readonly PushSubscription[]> {
    const scope = this.scope.current();

    if (scope === null) {
      return subscriptions;
    }

    const receipts = await Promise.all(
      subscriptions.map((each) => this.effects.find(receiptIn(scope, each))),
    );

    // A receipt is claimed only after the push, so one that was never settled counts too.
    return subscriptions.filter((_, at) => receipts[at]?.state === 'none');
  }

  async keep(subscriptions: readonly PushSubscription[]): Promise<void> {
    const scope = this.scope.current();

    if (scope === null) {
      return;
    }

    await Promise.all(
      subscriptions.map(async (each) => {
        const receipt = receiptIn(scope, each);

        await this.effects.claim(receipt);
        await this.effects.settle(receipt, null);
      }),
    );
  }
}
