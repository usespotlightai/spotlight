import { StarSpotlightCommand } from '@github/application/commands/star-spotlight.command';
import type { StarRead } from '@github/application/ports/repository-stars.port';
import { ReadSpotlightStarQuery } from '@github/application/queries/read-spotlight-star.query';
import { SpotlightStarResponseDto } from '@github/presentation/http/dto/spotlight-star.response.dto';
import { Controller, Get, Put } from '@nestjs/common';
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import {
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { AuthenticatedUser } from '@platform/http/authenticated-user';
import { CurrentUser } from '@platform/http/decorators/current-user.decorator';

@ApiTags('github')
@ApiUnauthorizedResponse({ description: 'No valid session' })
@Controller('me/github/star')
export class SpotlightStarController {
  constructor(
    private readonly queryBus: QueryBus,
    private readonly commandBus: CommandBus,
  ) {}

  @Get()
  @ApiOperation({
    operationId: 'readSpotlightStar',
    summary:
      'Whether your GitHub account stars the Spotlight repository on GitHub',
  })
  @ApiOkResponse({ type: SpotlightStarResponseDto })
  async read(
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<SpotlightStarResponseDto> {
    return new SpotlightStarResponseDto(
      await this.queryBus.execute<ReadSpotlightStarQuery, StarRead>(
        new ReadSpotlightStarQuery(user.id),
      ),
    );
  }

  @Put()
  @ApiOperation({
    operationId: 'starSpotlight',
    summary: 'Star the Spotlight repository with your GitHub account',
    description:
      'unknown when your GitHub sign-in has no permission to star, or GitHub did not answer',
  })
  @ApiOkResponse({ type: SpotlightStarResponseDto })
  async star(
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<SpotlightStarResponseDto> {
    return new SpotlightStarResponseDto(
      await this.commandBus.execute<StarSpotlightCommand, StarRead>(
        new StarSpotlightCommand(user.id),
      ),
    );
  }
}
