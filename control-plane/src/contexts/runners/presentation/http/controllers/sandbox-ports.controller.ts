import {
  BadRequestException,
  Body,
  Controller,
  Headers,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  Put,
} from '@nestjs/common';
import { CommandBus } from '@nestjs/cqrs';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOperation,
  ApiTags,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { bearerIn } from '@platform/http/bearer';
import { AllowAnonymous } from '@platform/http/decorators/allow-anonymous.decorator';
import { InAudience } from '@platform/http/decorators/in-audience.decorator';
import { ReportSandboxPortsCommand } from '@runners/application/commands/sandbox.commands';
import type { ReportedPort } from '@runners/application/services/sandbox-servers.service';
import { SandboxPortsRequestDto } from '@runners/presentation/http/dto/sandbox-ports.request.dto';

const UNKNOWN =
  'Missing, wrong or no longer valid sandbox token, or not this sandbox';

const isText = (value: unknown): value is string => typeof value === 'string';

const isTextList = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((each: unknown) => isText(each));

const portsIn = (body: unknown): readonly ReportedPort[] | null => {
  const ports: unknown =
    typeof body === 'object' && body !== null && 'ports' in body
      ? body.ports
      : null;

  if (!Array.isArray(ports)) {
    return null;
  }

  const listed: readonly unknown[] = ports;
  const read: ReportedPort[] = [];

  for (const each of listed) {
    if (
      typeof each !== 'object' ||
      each === null ||
      !('port' in each) ||
      typeof each.port !== 'number' ||
      !('address' in each) ||
      !isText(each.address) ||
      !('process' in each) ||
      !isText(each.process) ||
      !('command' in each) ||
      !isTextList(each.command) ||
      !('cwd' in each) ||
      !isText(each.cwd)
    ) {
      return null;
    }

    read.push({
      port: each.port,
      address: each.address,
      process: each.process,
      command: each.command,
      cwd: each.cwd,
    });
  }

  return read;
};

@ApiTags('runners')
@ApiBearerAuth()
@AllowAnonymous()
@InAudience('hosts')
@Controller('sandboxes/:sandboxId/ports')
export class SandboxPortsController {
  constructor(private readonly commandBus: CommandBus) {}

  @Put()
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    operationId: 'reportSandboxPorts',
    summary:
      'Report every TCP port that a process of the agent user listens on in the sandbox',
    description:
      'The bearer is the sandbox token. Send the full list each time it changes, and again now and then: the last report wins.',
  })
  @ApiNoContentResponse()
  @ApiBadRequestResponse({ description: 'The list of ports is malformed' })
  @ApiNotFoundResponse({ description: UNKNOWN })
  @ApiUnprocessableEntityResponse({
    description:
      'A port is outside 1 to 65535, named twice, or the list is too long',
  })
  async report(
    @Param('sandboxId') sandboxId: string,
    @Headers('authorization') authorization: string | undefined,
    @Body() body: SandboxPortsRequestDto,
  ): Promise<void> {
    const ports = portsIn(body);

    if (!ports) {
      throw new BadRequestException(
        'ports must be a list of { port, address, process, command, cwd }',
      );
    }

    const reported = await this.commandBus.execute<
      ReportSandboxPortsCommand,
      boolean
    >(new ReportSandboxPortsCommand(sandboxId, bearerIn(authorization), ports));

    if (!reported) {
      throw new NotFoundException(UNKNOWN);
    }
  }
}
