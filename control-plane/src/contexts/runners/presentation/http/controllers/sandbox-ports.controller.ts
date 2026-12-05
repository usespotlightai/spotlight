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
import { SandboxPortsRequestDto } from '@runners/presentation/http/dto/sandbox-ports.request.dto';
import { portsIn } from '@runners/presentation/http/listening-ports-in';

const UNKNOWN =
  'Missing, wrong or no longer valid sandbox token, or not this sandbox';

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
