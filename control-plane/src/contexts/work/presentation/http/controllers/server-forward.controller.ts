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
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { AuthenticatedUser } from '@platform/http/authenticated-user';
import { CurrentUser } from '@platform/http/decorators/current-user.decorator';
import { ForwardServerCommand } from '@work/application/commands/forward-server.command';
import type { ServerForwardDto } from '@work/application/dto/server-forward.dto';
import { ForwardServerRequestDto } from '@work/presentation/http/dto/server-forward.request.dto';
import { ServerForwardResponseDto } from '@work/presentation/http/dto/server-forward.response.dto';

const askedIn = (
  body: Partial<Record<keyof ForwardServerRequestDto, unknown>> | undefined,
): { task: string; port: number } => {
  const task = typeof body?.task === 'string' ? body.task.trim() : '';
  const port = body?.port;

  if (task === '' || typeof port !== 'number' || !Number.isInteger(port)) {
    throw new BadRequestException('Name a task and a whole-number port.');
  }

  return { task, port };
};

@ApiTags('server-forwards')
@ApiUnauthorizedResponse({ description: 'No valid session' })
@Controller('server-forwards')
export class ServerForwardController {
  constructor(private readonly commandBus: CommandBus) {}

  @Post()
  @ApiOperation({
    operationId: 'forwardServer',
    summary:
      'Hold the sandbox of a task for a forward of one of its servers, and get the lease that opens its sockets',
  })
  @ApiBody({ type: ForwardServerRequestDto })
  @ApiCreatedResponse({ type: ServerForwardResponseDto })
  @ApiBadRequestResponse({
    description: 'No task, or the port is not a whole number',
  })
  @ApiNotFoundResponse({
    description:
      'No such task that the caller may forward from, or no server of its live sandbox listens on the port',
  })
  @ApiForbiddenResponse({
    description:
      'The caller is not a member of the team, nor a workspace admin',
  })
  async forward(
    @Body() body: ForwardServerRequestDto | undefined,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<ServerForwardResponseDto> {
    const asked = askedIn(body);
    const forward = await this.commandBus.execute<
      ForwardServerCommand,
      ServerForwardDto | null
    >(new ForwardServerCommand(user.id, asked.task, asked.port));

    if (!forward) {
      throw new NotFoundException(
        `Can’t forward a port for task ${asked.task}. The task may not exist or you may not have access.`,
      );
    }

    return new ServerForwardResponseDto(forward);
  }
}
