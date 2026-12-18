import { Controller, Get, HttpStatus, Inject, Res } from '@nestjs/common';
import {
  ApiOkResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
} from '@nestjs/swagger';
import { ReadinessChecks } from '@platform/health/readiness-checks';
import { AllowAnonymous } from '@platform/http/decorators/allow-anonymous.decorator';
import { InAudience } from '@platform/http/decorators/in-audience.decorator';
import { HealthResponseDto } from '@platform/http/dto/health.response.dto';
import {
  ReadinessCheckDto,
  ReadinessResponseDto,
} from '@platform/http/dto/readiness.response.dto';
import { HostResolution } from '@platform/outbound/host-resolution';
import {
  LOGGER,
  type LoggerPort,
} from '@shared-kernel/application/ports/logger.port';
import type { Response } from 'express';

@ApiTags('health')
@InAudience('hosts')
@Controller('health')
export class HealthController {
  #stuck = false;

  constructor(
    private readonly readiness: ReadinessChecks,
    private readonly resolution: HostResolution,
    @Inject(LOGGER) private readonly logger: LoggerPort,
  ) {}

  // A process whose system resolver is stuck reaches no name until it restarts, so it reports itself unhealthy (R11-P1-94).
  @Get()
  @AllowAnonymous()
  @ApiOperation({ operationId: 'getHealth', summary: 'Liveness probe' })
  @ApiOkResponse({ type: HealthResponseDto })
  @ApiServiceUnavailableResponse({ type: HealthResponseDto })
  handle(@Res({ passthrough: true }) res: Response): HealthResponseDto {
    const since = this.resolution.stuckSince();
    const stuck = since !== null;

    if (since !== null && !this.#stuck) {
      this.logger.error(
        { since: since.toISOString() },
        `Name lookups have been stuck in this process since ${since.toISOString()}; it reports itself unhealthy`,
      );
    }
    this.#stuck = stuck;

    res.status(stuck ? HttpStatus.SERVICE_UNAVAILABLE : HttpStatus.OK);

    return new HealthResponseDto(stuck);
  }

  @Get('ready')
  @AllowAnonymous()
  @ApiOperation({ operationId: 'getReadiness', summary: 'Readiness probe' })
  @ApiOkResponse({ type: ReadinessResponseDto })
  @ApiServiceUnavailableResponse({ type: ReadinessResponseDto })
  async ready(
    @Res({ passthrough: true }) res: Response,
  ): Promise<ReadinessResponseDto> {
    const outcomes = await this.readiness.run();

    for (const outcome of outcomes) {
      if (!outcome.ok) {
        this.logger.warn(
          { err: outcome.error, check: outcome.name },
          'Readiness check failed',
        );
      }
    }

    const body = new ReadinessResponseDto(
      outcomes.map(
        (each) => new ReadinessCheckDto(each.name, each.ok ? 'ok' : 'failed'),
      ),
    );

    res.status(
      body.status === 'ready' ? HttpStatus.OK : HttpStatus.SERVICE_UNAVAILABLE,
    );

    return body;
  }
}
