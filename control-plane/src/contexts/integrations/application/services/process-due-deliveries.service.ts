import { ReadDeliveryCommand } from '@integrations/application/commands/read-delivery.command';
import type { DeliveryWorkPort } from '@integrations/application/ports/delivery-work.port';
import type {
  DeliveryKey,
  InboundDelivery,
} from '@integrations/domain/aggregates/inbound-delivery.aggregate';
import { InboundDeliveryVersionConflictError } from '@integrations/domain/exceptions/inbound-delivery-version-conflict.error';
import type { InboundDeliveryRepository } from '@integrations/domain/repositories/inbound-delivery.repository';
import { DeliveryFailure } from '@integrations/domain/value-objects/delivery-failure.vo';
import type { ClockPort } from '@shared-kernel/application/ports/clock.port';
import type { CommandHandlerPort } from '@shared-kernel/application/ports/command-handler.port';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import type { TelemetryPort } from '@shared-kernel/application/ports/telemetry.port';
import type {
  EntriesApart,
  EntriesApartOf,
} from '@shared-kernel/application/services/entries-apart';
import { textOfError } from '@shared-kernel/application/services/text-of-error';

const CLAIM_WINDOW = 20;

const keyOf = ({ integration, teamId, id }: DeliveryKey): string =>
  `${integration.value} ${teamId?.value ?? ''} ${id.value}`;

export class ProcessDueDeliveries implements DeliveryWorkPort {
  readonly #claims: EntriesApart;

  // Those that could not be claimed, by the key they rest under.
  readonly #failed = new Map<string, DeliveryKey>();

  constructor(
    private readonly deliveries: InboundDeliveryRepository,
    private readonly reading: CommandHandlerPort<
      ReadDeliveryCommand,
      DeliveryFailure | null
    >,
    private readonly clock: ClockPort,
    private readonly logger: LoggerPort,
    private readonly telemetry: TelemetryPort,
    apart: EntriesApartOf,
  ) {
    this.#claims = apart.job('Claiming deliveries');
  }

  async workOne(): Promise<boolean> {
    const claimed = await this.claimNext();

    if (!claimed) {
      return false;
    }

    const ids = {
      deliveryId: claimed.id.value,
      integration: claimed.integration.value,
      workspaceId: claimed.to?.workspaceId.value,
      teamId: claimed.to?.teamId.value,
    };

    await this.telemetry.inSpan('Reading a delivery', ids, async () => {
      const finished = await this.read(claimed, ids);

      try {
        await this.deliveries.save(finished);
      } catch (error) {
        if (!(error instanceof InboundDeliveryVersionConflictError)) {
          throw error;
        }

        this.logger.warn(
          { ...ids, err: error },
          'A delivery was claimed again before its read finished',
        );
      }
    });

    return true;
  }

  async processDue(limit = 100): Promise<number> {
    let worked = 0;

    while (worked < limit && (await this.workOne())) {
      worked += 1;
    }

    return worked;
  }

  // One that cannot be loaded stays waiting and is tried again later. The others do not wait for it.
  private async claimNext(): Promise<InboundDelivery | null> {
    const now = this.clock.now();
    const candidates = await this.deliveries.claimCandidates(
      now,
      CLAIM_WINDOW,
      this.resting(),
    );

    for (const candidate of candidates) {
      const key = keyOf(candidate);
      const worked = await this.#claims.work(
        {
          key,
          about: { teamId: candidate.teamId?.value },
          named: {
            deliveryId: candidate.id.value,
            integration: candidate.integration.value,
          },
        },
        () => this.claimed(candidate, now),
      );

      if (worked.kind === 'failed') {
        this.#failed.set(key, candidate);
      }

      if (worked.kind === 'done' && worked.value) {
        return worked.value;
      }
    }

    return null;
  }

  private async claimed(
    candidate: DeliveryKey,
    now: Date,
  ): Promise<InboundDelivery | null> {
    const found = await this.deliveries.current(candidate);

    if (!found?.isClaimableAt(now)) {
      return null;
    }

    try {
      await this.deliveries.save(found.claimed(now));
    } catch (error) {
      if (error instanceof InboundDeliveryVersionConflictError) {
        return null;
      }
      throw error;
    }

    return this.deliveries.current(candidate);
  }

  private resting(): readonly DeliveryKey[] {
    const resting = new Set(this.#claims.resting());

    for (const key of this.#failed.keys()) {
      if (!resting.has(key)) {
        this.#failed.delete(key);
      }
    }

    return [...this.#failed.values()];
  }

  private async read(
    claimed: InboundDelivery,
    ids: Readonly<Record<string, string | undefined>>,
  ): Promise<InboundDelivery> {
    const failure = await this.reading
      .execute(
        new ReadDeliveryCommand({
          integration: claimed.integration,
          to: claimed.to,
          id: claimed.id,
          receivedAs: claimed.receivedAs,
          headers: claimed.headers,
          body: claimed.body,
          causeFiringId: claimed.causeFiringId,
        }),
      )
      .catch((error: unknown) => {
        this.logger.error(
          { ...ids, err: error },
          'A delivery failed in Spotlight',
        );

        // A failure in Spotlight itself, such as a task that cannot be loaded, may pass or be mended by a deploy, so the delivery is tried again with its other attempts.
        return DeliveryFailure.transient(textOfError(error));
      });

    return failure
      ? this.failed(claimed, failure, ids)
      : claimed.worked(this.clock.now());
  }

  private failed(
    claimed: InboundDelivery,
    failure: DeliveryFailure,
    ids: Readonly<Record<string, string | undefined>>,
  ): InboundDelivery {
    const failed = claimed.failedWith(failure, this.clock.now());

    if (failed.gaveUp) {
      this.logger.error(
        { ...ids, reason: failure.reason, attempts: failed.attempts },
        'Gave up reading a delivery',
      );
    } else {
      this.logger.warn(
        { ...ids, reason: failure.reason, attempts: failed.attempts },
        'Reading a delivery',
      );
    }

    return failed;
  }
}
