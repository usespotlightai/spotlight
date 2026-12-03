import { AcceptDeliveryCommand } from '@integrations/application/commands/accept-delivery.command';
import type { DeliveryReceipt } from '@integrations/application/dto/delivery-receipt.dto';
import type {
  MissedDeliveriesPort,
  MissedDelivery,
} from '@integrations/application/ports/missed-deliveries.port';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';

export const RECOVER_EVERY_MS = 60_000;

const MAX_PER_RUN = 20;

const MAX_TRIES = 3;

const because = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

export class RecoverMissedDeliveries {
  readonly #failures = new Map<string, number>();

  constructor(
    private readonly deliveries: MissedDeliveriesPort,
    private readonly accepting: CommandHandlerPort<
      AcceptDeliveryCommand,
      DeliveryReceipt
    >,
    private readonly logger: LoggerPort,
  ) {}

  async recover(): Promise<void> {
    const missed = this.deliveries.missed();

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

      if (receipt.kind === 'accepted') {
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
