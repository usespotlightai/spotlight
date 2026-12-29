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
import type { AgentPresenceDto } from '@work/application/dto/agent-presence.dto';
import { ListAgentPresenceQuery } from '@work/application/queries/list-agent-presence.query';
import { AgentPresenceResponseDto } from '@work/presentation/http/dto/agent-presence.response.dto';

@ApiTags('agents')
@ApiUnauthorizedResponse({ description: 'No valid session' })
@Controller('workspaces/:slug/agents/presence')
export class AgentPresenceController {
  constructor(private readonly queryBus: QueryBus) {}

  @Get()
  @ApiOperation({
    operationId: 'listAgentPresence',
    summary: 'What each agent that the caller sees is doing',
  })
  @ApiParam({ name: 'slug', example: 'acme' })
  @ApiOkResponse({ type: AgentPresenceResponseDto, isArray: true })
  @ApiNotFoundResponse({ description: 'No such workspace for this caller' })
  async list(
    @Param('slug') slug: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<AgentPresenceResponseDto[]> {
    const presences = await this.queryBus.execute<
      ListAgentPresenceQuery,
      readonly AgentPresenceDto[] | null
    >(new ListAgentPresenceQuery(slug, user.id));

    if (!presences) {
      throw new NotFoundException();
    }

    return presences.map((each) => new AgentPresenceResponseDto(each));
  }
}
