import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import type { Leadership } from '@platform/redis/leadership';
import { BackgroundWork } from '@platform/workers/background-work';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import {
  RECONCILE_EVERY_MS,
  type ReconcileTaskPullRequests,
} from '@work/application/services/reconcile-task-pull-requests.service';

@Injectable()
export class ReconcileTaskPullRequestsWorker implements OnModuleDestroy {
  #ticking: Promise<void> | null = null;
  #stopped = false;

  constructor(
    private readonly reconciling: ReconcileTaskPullRequests,
    private readonly leadership: Leadership,
    private readonly logger: LoggerPort,
  ) {}

  async onModuleDestroy(): Promise<void> {
    this.#stopped = true;
    await this.#ticking;
  }

  @Interval(RECONCILE_EVERY_MS)
  async tick(): Promise<void> {
    if (this.#ticking || this.#stopped || !this.leadership.held()) {
      return;
    }

    this.#ticking = BackgroundWork.run(() => this.reconciling.reconcile())
      .then(() => undefined)
      .catch((error: unknown) => {
        this.logger.error(
          { err: error },
          'Reconciling task pull requests with GitHub',
        );
      });
    await this.#ticking;
    this.#ticking = null;
  }
}
