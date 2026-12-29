import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import type { Leadership } from '@platform/redis/leadership';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import {
  RENEW_QUIET_EVERY_MS,
  type SessionRenewals,
} from '@work/application/services/session-renewals.service';

@Injectable()
export class RenewQuietSessionsWorker implements OnModuleDestroy {
  #ticking: Promise<void> | null = null;
  #stopped = false;

  constructor(
    private readonly renewals: SessionRenewals,
    private readonly leadership: Leadership,
    private readonly logger: LoggerPort,
  ) {}

  async onModuleDestroy(): Promise<void> {
    this.#stopped = true;
    await this.#ticking;
  }

  @Interval(RENEW_QUIET_EVERY_MS)
  async tick(): Promise<void> {
    if (this.#ticking || this.#stopped || !this.leadership.held()) {
      return;
    }

    this.#ticking = this.renewals.renewQuiet().catch((error: unknown) => {
      this.logger.error({ err: error }, 'Renewing the quiet sessions of chats');
    });
    await this.#ticking;
    this.#ticking = null;
  }
}
