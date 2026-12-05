import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  Put,
} from '@nestjs/common';
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { bearerIn } from '@platform/http/bearer';
import { AllowAnonymous } from '@platform/http/decorators/allow-anonymous.decorator';
import { InAudience } from '@platform/http/decorators/in-audience.decorator';
import { KeepSandboxServersCommand } from '@runners/application/commands/sandbox.commands';
import type { KeptServerDto } from '@runners/application/dto/kept-server.dto';
import { ListSandboxKeptServersQuery } from '@runners/application/queries/sandbox-servers.queries';
import { SandboxServersRequestDto } from '@runners/presentation/http/dto/sandbox-ports.request.dto';
import { SandboxServersResponseDto } from '@runners/presentation/http/dto/sandbox-servers.response.dto';
import { serversIn } from '@runners/presentation/http/listening-ports-in';

const UNKNOWN =
  'Missing, wrong or no longer valid sandbox token, or not this sandbox';

@ApiTags('runners')
@ApiBearerAuth()
@AllowAnonymous()
@InAudience('hosts')
@Controller('sandboxes/:sandboxId/servers')
export class SandboxServersController {
  constructor(
    private readonly commandBus: CommandBus,
    private readonly queryBus: QueryBus,
  ) {}

  @Get()
  @ApiOperation({
    operationId: 'listSandboxKeptServers',
    summary:
      'Read the servers that a sandbox of the same task or chat kept, so that a new sandbox can start them again',
    description: 'The bearer is the sandbox token.',
  })
  @ApiOkResponse({ type: SandboxServersResponseDto })
  @ApiNotFoundResponse({ description: UNKNOWN })
  async list(
    @Param('sandboxId') sandboxId: string,
    @Headers('authorization') authorization: string | undefined,
  ): Promise<SandboxServersResponseDto> {
    const servers = await this.queryBus.execute<
      ListSandboxKeptServersQuery,
      readonly KeptServerDto[] | null
    >(new ListSandboxKeptServersQuery(sandboxId, bearerIn(authorization)));

    if (!servers) {
      throw new NotFoundException(UNKNOWN);
    }

    return new SandboxServersResponseDto(servers);
  }

  @Put()
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    operationId: 'keepSandboxServers',
    summary:
      'Record the servers the sandbox keeps across turns, so that a person can see and start them again',
    description:
      'The bearer is the sandbox token. The sandbox keeps a server that listens when a turn ends, and one the agent shows with spotlight show.',
  })
  @ApiNoContentResponse()
  @ApiBadRequestResponse({ description: 'The list of servers is malformed' })
  @ApiNotFoundResponse({ description: UNKNOWN })
  @ApiConflictResponse({
    description:
      'The sandbox works for no task or chat, so it keeps no servers',
  })
  @ApiUnprocessableEntityResponse({
    description:
      'A port is outside 1 to 65535, a label is too long, or the list is too long',
  })
  async keep(
    @Param('sandboxId') sandboxId: string,
    @Headers('authorization') authorization: string | undefined,
    @Body() body: SandboxServersRequestDto,
  ): Promise<void> {
    const servers = serversIn(body);

    if (!servers) {
      throw new BadRequestException(
        'servers must be a list of { port, address, process, command, cwd, label }',
      );
    }

    const kept = await this.commandBus.execute<
      KeepSandboxServersCommand,
      boolean
    >(
      new KeepSandboxServersCommand(
        sandboxId,
        bearerIn(authorization),
        servers,
      ),
    );

    if (!kept) {
      throw new NotFoundException(UNKNOWN);
    }
  }
}
