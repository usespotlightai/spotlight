import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  Post,
} from '@nestjs/common';
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import {
  ApiBody,
  ApiConflictResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
  ApiUnauthorizedResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import type { AuthenticatedUser } from '@platform/http/authenticated-user';
import { CurrentUser } from '@platform/http/decorators/current-user.decorator';
import { RetryHeldHarnessesCommand } from '@runs/application/commands/harness-hold.commands';
import type { HarnessDto } from '@runs/application/dto/harness.dto';
import { ListHarnessesQuery } from '@runs/application/queries/list-harnesses.query';
import { RetryHeldHarnessesRequestDto } from '@runs/presentation/http/dto/harness-retry.request.dto';
import {
  HarnessModelResponseDto,
  HarnessResponseDto,
} from '@runs/presentation/http/dto/harness.response.dto';

@ApiTags('harnesses')
@ApiUnauthorizedResponse({ description: 'No valid session' })
@ApiParam({ name: 'slug', example: 'acme' })
@Controller('workspaces/:slug/harnesses')
export class HarnessController {
  constructor(
    private readonly queryBus: QueryBus,
    private readonly commandBus: CommandBus,
  ) {}

  @Post('retry')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    operationId: 'retryHeldHarnesses',
    summary: 'Try a held harness again',
    description:
      'After the runner credential was fixed or moved to another account, the held harness lets its next queued run start, to see whether it works now. That run costs no attempt when it meets the hold again; the harness then stays held until the new reset, and a retry is refused for 5 minutes, twice as long for each retry in a row that meets it, 60 at most.',
  })
  @ApiNoContentResponse({ description: 'The next queued run may start' })
  @ApiUnprocessableEntityResponse({ description: 'No harness named' })
  @ApiConflictResponse({
    description:
      'The run the last retry let through met the hold again; retry in a few minutes',
  })
  @ApiNotFoundResponse({ description: 'No such workspace for this caller' })
  @ApiBody({ type: RetryHeldHarnessesRequestDto })
  async retry(
    @Param('slug') slug: string,
    @Body() body: RetryHeldHarnessesRequestDto | undefined,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<void> {
    const retried = await this.commandBus.execute<
      RetryHeldHarnessesCommand,
      boolean
    >(
      new RetryHeldHarnessesCommand(
        slug,
        user.id,
        typeof body?.harness === 'string' ? body.harness : '',
      ),
    );

    if (!retried) {
      throw new NotFoundException();
    }
  }

  @Get()
  @ApiOperation({
    operationId: 'listHarnesses',
    summary: 'List the harnesses a run can use',
  })
  @ApiOkResponse({ type: HarnessResponseDto, isArray: true })
  @ApiNotFoundResponse({ description: 'No such workspace for this caller' })
  async list(
    @Param('slug') slug: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<HarnessResponseDto[]> {
    const harnesses = await this.queryBus.execute<
      ListHarnessesQuery,
      HarnessDto[] | null
    >(new ListHarnessesQuery(slug, user.id));

    if (!harnesses) {
      throw new NotFoundException();
    }

    return harnesses.map(
      (harness) =>
        new HarnessResponseDto(
          harness.id,
          harness.name,
          harness.models.map(
            (model) => new HarnessModelResponseDto(model.id, model.name),
          ),
          harness.defaultModel,
          harness.efforts,
        ),
    );
  }
}
