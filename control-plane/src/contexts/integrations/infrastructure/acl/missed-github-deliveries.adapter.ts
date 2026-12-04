import type { MissedHookDeliveriesPort } from '@github/application/ports/missed-hook-deliveries.port';
import type {
  MissedDeliveriesPort,
  MissedDelivery,
} from '@integrations/application/ports/missed-deliveries.port';
import type { Delivered } from '@integrations/application/ports/webhook-provider.port';

export class MissedGitHubDeliveries implements MissedDeliveriesPort {
  readonly integration = 'github';

  constructor(private readonly github: MissedHookDeliveriesPort) {}

  missed(): readonly MissedDelivery[] {
    return this.github
      .missed()
      .map((each) => ({ id: each.guid, attempt: each.attemptId }));
  }

  answered(): readonly MissedDelivery[] {
    return this.github
      .answered()
      .map((each) => ({ id: each.guid, attempt: each.attemptId }));
  }

  confirmed(missed: MissedDelivery): void {
    this.github.confirmed(missed.id);
  }

  async read(missed: MissedDelivery): Promise<Delivered> {
    const { headers, body, raw } = await this.github.requestOf({
      guid: missed.id,
      attemptId: missed.attempt,
    });

    return { headers, body, raw };
  }

  recovered(missed: MissedDelivery): void {
    this.github.recovered(missed.id);
  }
}
