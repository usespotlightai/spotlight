import type {
  AgentSpendingDto,
  WakeUpDto,
} from '@agents/application/dto/agent-activity.dto';
import { ListWakeUpsQuery } from '@agents/application/queries/list-wake-ups.query';
import { ReadAgentSpendingQuery } from '@agents/application/queries/read-agent-spending.query';
import {
  AgentSpendingResponseDto,
  WakeUpResponseDto,
} from '@agents/presentation/http/dto/agent-activity.response.dto';
import { Controller, Get, NotFoundException, Param } from '@nestjs/common';
import { QueryBus } from '@nestjs/cqrs';
import {
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { AuthenticatedUser } from '@platform/http/authenticated-user';
import { CurrentUser } from '@platform/http/decorators/current-user.decorator';

@ApiTags('agents')
@ApiUnauthorizedResponse({ description: 'No valid session' })
@ApiNotFoundResponse({ description: 'No such agent for this caller' })
@ApiParam({ name: 'agentId', example: '3f8a1c6e-5d27-4b9a-8e40-7c1d2f6b9a35' })
@Controller('agents/:agentId')
export class AgentActivityController {
  constructor(private readonly queryBus: QueryBus) {}

  @Get('wake-ups')
  @ApiOperation({
    operationId: 'listWakeUps',
    summary: 'List the last 100 things an agent started by itself',
    description:
      'Newest first. Those in private chats show only to the person of that chat.',
  })
  @ApiOkResponse({ type: WakeUpResponseDto, isArray: true })
  async wakeUps(
    @Param('agentId') agentId: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<WakeUpResponseDto[]> {
    const listed = await this.queryBus.execute<
      ListWakeUpsQuery,
      readonly WakeUpDto[] | null
    >(new ListWakeUpsQuery(agentId, user.id));

    if (!listed) {
      throw new NotFoundException();
    }

    return listed.map((each) => new WakeUpResponseDto(each));
  }

  @Get('spending')
  @ApiOperation({
    operationId: 'readAgentSpending',
    summary: 'Read what an agent spent this month on its own work',
  })
  @ApiOkResponse({ type: AgentSpendingResponseDto })
  async spending(
    @Param('agentId') agentId: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<AgentSpendingResponseDto> {
    const spending = await this.queryBus.execute<
      ReadAgentSpendingQuery,
      AgentSpendingDto | null
    >(new ReadAgentSpendingQuery(agentId, user.id));

    if (!spending) {
      throw new NotFoundException();
    }

    return new AgentSpendingResponseDto(spending);
  }
}
