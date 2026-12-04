import {
  BadRequestException,
  Body,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  NotFoundException,
  Post,
} from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import { AdminController } from '@platform/http/decorators/admin-controller.decorator';
import {
  DEV_CLOCK,
  type DevClock,
  devClockStepOf,
} from '@platform/time/dev-clock';
import { DevSweeps } from '@platform/time/dev-sweeps';

interface DevClockReading {
  readonly now: string;
  readonly aheadMs: number;
  readonly aheadDays: number;
  readonly swept?: string[];
  readonly failed?: string[];
}

const DAY_MS = 24 * 60 * 60_000;

// Dev only (SPOTLIGHT_DEV_CLOCK): moves the clock of the control plane and its database forward. Off, every route answers 404.
@ApiExcludeController()
@AdminController('dev/clock')
export class AdminDevClockController {
  constructor(
    @Inject(DEV_CLOCK) private readonly clock: DevClock | null,
    private readonly sweeps: DevSweeps,
  ) {}

  @Get()
  read(): DevClockReading {
    return this.readingOf(this.on());
  }

  @Post()
  @HttpCode(HttpStatus.OK)
  async advance(
    @Body() body: { advance?: unknown; sweep?: unknown } | undefined,
  ): Promise<DevClockReading> {
    const clock = this.on();
    const step = devClockStepOf(body?.advance);

    if (step === null) {
      throw new BadRequestException(
        'Sorry, advance must be a step forward such as "8d", "12h" or "90m". The dev clock never goes back; DELETE puts it on real time.',
      );
    }

    await clock.advance(step);
    const sweeps =
      body?.sweep === false
        ? { swept: [], failed: [] }
        : await this.sweeps.runAll();

    return { ...this.readingOf(clock), ...sweeps };
  }

  @Delete()
  async rewind(): Promise<DevClockReading> {
    const clock = this.on();

    await clock.rewind();
    return this.readingOf(clock);
  }

  private on(): DevClock {
    if (!this.clock) {
      throw new NotFoundException();
    }

    return this.clock;
  }

  private readingOf(clock: DevClock): DevClockReading {
    return {
      now: clock.now().toISOString(),
      aheadMs: clock.aheadMs,
      aheadDays: Math.round((clock.aheadMs / DAY_MS) * 100) / 100,
    };
  }
}
