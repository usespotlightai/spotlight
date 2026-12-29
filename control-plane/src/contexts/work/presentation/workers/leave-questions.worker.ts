import { Injectable, type OnModuleDestroy } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import type { Leadership } from '@platform/redis/leadership';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import {
  LEAVE_QUESTIONS_EVERY_MS,
  type TaskQuestions,
} from '@work/application/services/task-questions.service';

@Injectable()
export class LeaveQuestionsWorker implements OnModuleDestroy {
  #ticking: Promise<void> | null = null;
  #stopped = false;

  constructor(
    private readonly questions: TaskQuestions,
    private readonly leadership: Leadership,
    private readonly logger: LoggerPort,
  ) {}

  async onModuleDestroy(): Promise<void> {
    this.#stopped = true;
    await this.#ticking;
  }

  @Interval(LEAVE_QUESTIONS_EVERY_MS)
  async tick(): Promise<void> {
    if (this.#ticking || this.#stopped || !this.leadership.held()) {
      return;
    }

    this.#ticking = this.questions.leaveOverdue().catch((error: unknown) => {
      this.logger.error(
        { err: error },
        'Leaving questions that no agent answered to people',
      );
    });
    await this.#ticking;
    this.#ticking = null;
  }
}
