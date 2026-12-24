import { AcceptDeliveryCommand } from '@integrations/application/commands/accept-delivery.command';
import type { DeliveryReceipt } from '@integrations/application/dto/delivery-receipt.dto';
import type {
  MissedDeliveriesPort,
  MissedDelivery,
} from '@integrations/application/ports/missed-deliveries.port';
import type { InboundDeliveryRepository } from '@integrations/domain/repositories/inbound-delivery.repository';
import { IntegrationKey } from '@integrations/domain/value-objects/integration-key.vo';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';

export const RECOVER_EVERY_MS = 60_000;

const MAX_PER_RUN = 20;

const MAX_TRIES = 3;

const because = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

export class RecoverMissedDeliveries {
  readonly #failures = new Map<string, number>();
  readonly #reported = new Set<string>();

  constructor(
    private readonly deliveries: MissedDeliveriesPort,
    private readonly received: Pick<InboundDeliveryRepository, 'receivedAmong'>,
    private readonly accepting: CommandHandlerPort<
      AcceptDeliveryCommand,
      DeliveryReceipt
    >,
    private readonly logger: LoggerPort,
  ) {}

  async recover(): Promise<void> {
    const failed = this.deliveries.missed();
    const lost = await this.lost();
    // A delivery that another server answered can fail later, and is tried once in each run all the same.
    const missed = [
      ...failed,
      ...lost.filter((each) => !failed.some(({ id }) => id === each.id)),
    ];

    this.forgetAllBut(missed);

    const due = missed
      .filter((each) => (this.#failures.get(each.id) ?? 0) < MAX_TRIES)
      .slice(0, MAX_PER_RUN);

    for (const each of due) {
      await this.recoverOne(each);
    }
  }

  private async recoverOne(missed: MissedDelivery): Promise<void> {
    const ids = {
      integration: this.deliveries.integration,
      deliveryId: missed.id,
    };

    try {
      const receipt = await this.accepting.execute(
        new AcceptDeliveryCommand(
          this.deliveries.integration,
          null,
          await this.deliveries.read(missed),
          null,
        ),
      );

      if (receipt.kind === 'accepted' || receipt.kind === 'answered') {
        this.deliveries.recovered(missed);
        this.#failures.delete(missed.id);
        this.logger.info(ids, 'Took a missed delivery from the provider log');
        return;
      }

      this.failed(missed, ids, `the delivery was ${receipt.kind}`);
      this.logger.warn(
        { ...ids, receipt: receipt.kind },
        'A missed delivery read from the provider log was not accepted',
      );
    } catch (error) {
      this.failed(missed, ids, because(error));
    }
  }

  // GitHub counts a delivery another server answered as delivered, so only the deliveries held here tell it apart.
  private async lost(): Promise<readonly MissedDelivery[]> {
    const answered = this.deliveries.answered();

    if (answered.length === 0) {
      return [];
    }

    const held = await this.received.receivedAmong(
      IntegrationKey.of(this.deliveries.integration),
      answered.map((each) => each.id),
    );
    const lost = answered.filter((each) => {
      if (held.has(each.id)) {
        this.deliveries.confirmed(each);
      }

      return !held.has(each.id);
    });

    const unreported = lost.filter((each) => !this.#reported.has(each.id));

    this.#reported.clear();
    lost.forEach((each) => this.#reported.add(each.id));

    if (unreported.length > 0) {
      this.logger.warn(
        {
          integration: this.deliveries.integration,
          deliveryIds: unreported.map((each) => each.id),
        },
        'The provider logged deliveries as answered that never arrived here',
      );
    }

    return lost;
  }

  private failed(
    missed: MissedDelivery,
    ids: Record<string, string>,
    reason: string,
  ): void {
    const failures = (this.#failures.get(missed.id) ?? 0) + 1;

    this.#failures.set(missed.id, failures);
    this.logger.warn(
      { ...ids, reason, givesUp: failures >= MAX_TRIES },
      'Could not take a missed delivery from the provider log',
    );
  }

  private forgetAllBut(missed: readonly MissedDelivery[]): void {
    const still = new Set(missed.map((each) => each.id));

    for (const id of this.#failures.keys()) {
      if (!still.has(id)) {
        this.#failures.delete(id);
      }
    }
  }
}
