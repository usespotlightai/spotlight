import type { InsightsConfigChangeOutcomesDto } from '@insights/application/dto/config-change-outcomes.dto';
import { ReadConfigChangeOutcomesQuery } from '@insights/application/queries/read-config-change-outcomes.query';
import { OUTCOME_WINDOW_RUNS } from '@insights/domain/services/change-outcome-verdicts';
import { INSIGHTS_PERIODS } from '@insights/domain/value-objects/insights-period.vo';
import { InsightsConfigChangeOutcomesResponseDto } from '@insights/presentation/http/dto/config-change-outcomes.response.dto';
import { Controller, Get, Param, Query } from '@nestjs/common';
import { QueryBus } from '@nestjs/cqrs';
import {
  ApiBearerAuth,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiTags,
  ApiUnauthorizedResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { AllowWorkspaceTokens } from '@platform/http/decorators/allow-workspace-tokens.decorator';
import { CurrentPrincipal } from '@platform/http/decorators/current-principal.decorator';
import { InAudience } from '@platform/http/decorators/in-audience.decorator';
import type { Principal } from '@shared-kernel/domain/value-objects/principal.vo';

const DEFAULT_PERIOD = '30d';

const periodOf = (raw: unknown): string => {
  if (raw === undefined) {
    return DEFAULT_PERIOD;
  }

  return typeof raw === 'string' ? raw : '';
};

@ApiTags('insights')
@ApiBearerAuth()
@AllowWorkspaceTokens()
@ApiUnauthorizedResponse({ description: 'No valid session or token' })
@ApiNotFoundResponse({ description: 'No such team for this caller' })
@ApiUnprocessableEntityResponse({ description: 'No such period' })
@ApiParam({ name: 'teamId', type: String })
@InAudience('automation')
@Controller('teams/:teamId/insights')
export class ConfigChangeOutcomesController {
  constructor(private readonly queryBus: QueryBus) {}

  @Get('config-change-outcomes')
  @ApiOperation({
    operationId: 'readConfigChangeOutcomes',
    summary: `The outcome of each station config change in the period: collecting until ${OUTCOME_WINDOW_RUNS} runs after it have a person's verdict, then better, worse or no clear difference for each measure`,
  })
  @ApiQuery({
    name: 'period',
    required: false,
    enum: INSIGHTS_PERIODS,
    description:
      'How many whole UTC days, up to and including today, to look at; 30d by default',
  })
  @ApiOkResponse({ type: InsightsConfigChangeOutcomesResponseDto })
  async outcomes(
    @Param('teamId') teamId: string,
    @Query('period') period: unknown,
    @CurrentPrincipal() principal: Principal,
  ): Promise<InsightsConfigChangeOutcomesResponseDto> {
    return new InsightsConfigChangeOutcomesResponseDto(
      await this.queryBus.execute<
        ReadConfigChangeOutcomesQuery,
        InsightsConfigChangeOutcomesDto
      >(new ReadConfigChangeOutcomesQuery(teamId, principal, periodOf(period))),
    );
  }
}
