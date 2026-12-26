import {
  BadRequestException,
  Body,
  Controller,
  NotFoundException,
  Post,
} from '@nestjs/common';
import { CommandBus } from '@nestjs/cqrs';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { AuthenticatedUser } from '@platform/http/authenticated-user';
import { CurrentUser } from '@platform/http/decorators/current-user.decorator';
import { StartServerCommand } from '@work/application/commands/start-server.command';
import type { ServerStartOutcome } from '@work/application/dto/server-start.dto';
import { StartServerRequestDto } from '@work/presentation/http/dto/server-start.request.dto';
import { ServerStartResponseDto } from '@work/presentation/http/dto/server-start.response.dto';

const askedIn = (
  body: Partial<Record<keyof StartServerRequestDto, unknown>> | undefined,
): { task: string; port: number } => {
  const task = typeof body?.task === 'string' ? body.task.trim() : '';
  const port = body?.port;

  if (task === '' || typeof port !== 'number' || !Number.isInteger(port)) {
    throw new BadRequestException('Name a task and a whole-number port.');
  }

  return { task, port };
};

@ApiTags('server-starts')
@ApiUnauthorizedResponse({ description: 'No valid session' })
@Controller('server-starts')
export class ServerStartController {
  constructor(private readonly commandBus: CommandBus) {}

  @Post()
  @ApiOperation({
    operationId: 'startServer',
    summary:
      'Start a server that the sandbox of a task kept, with the same command in the same folder, without the run’s secrets',
  })
  @ApiBody({ type: StartServerRequestDto })
  @ApiCreatedResponse({ type: ServerStartResponseDto })
  @ApiBadRequestResponse({
    description: 'No task, or the port is not a whole number',
  })
  @ApiNotFoundResponse({
    description:
      'No such task that the caller may start a server of, or its sandbox kept no server on the port',
  })
  @ApiConflictResponse({
    description:
      'The sandbox of the task is not running, or the server did not start',
  })
  @ApiForbiddenResponse({
    description:
      'The caller is not a member of the team, nor a workspace admin',
  })
  async start(
    @Body() body: StartServerRequestDto | undefined,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<ServerStartResponseDto> {
    const asked = askedIn(body);
    const outcome = await this.commandBus.execute<
      StartServerCommand,
      ServerStartOutcome | null
    >(new StartServerCommand(user.id, asked.task, asked.port));

    if (!outcome) {
      throw new NotFoundException(
        `Can’t start a server for task ${asked.task}. The task may not exist or you may not have access.`,
      );
    }

    return new ServerStartResponseDto(outcome);
  }
}
