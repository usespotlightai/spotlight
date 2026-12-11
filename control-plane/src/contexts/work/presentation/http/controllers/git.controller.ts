import {
  BadRequestException,
  Controller,
  Get,
  NotFoundException,
  Param,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { CommandBus } from '@nestjs/cqrs';
import { ApiExcludeController } from '@nestjs/swagger';
import { CurrentMachine } from '@platform/http/decorators/current-machine.decorator';
import { MachineOnly } from '@platform/http/decorators/machine-only.decorator';
import { CarryGitCallCommand } from '@work/application/commands/carry-git-call.command';
import type {
  GitAnswerDto,
  GitService,
} from '@work/application/dto/git-call.dto';
import {
  type GitIncoming,
  type GitOutgoing,
  isGitService,
  writeGitAnswer,
} from '@work/presentation/http/git-answer';

@ApiExcludeController()
@Controller('git/:workId/:repo')
@MachineOnly()
export class GitController {
  constructor(private readonly commandBus: CommandBus) {}

  @Get('info/refs')
  async advertise(
    @Param('workId') workId: string,
    @Param('repo') repo: string,
    @Query('service') service: string,
    @CurrentMachine() runnerId: string,
    @Req() request: GitIncoming,
    @Res() response: GitOutgoing,
  ): Promise<void> {
    if (!service || !isGitService(service)) {
      throw new BadRequestException('unsupported git service');
    }

    await this.answer(
      await this.carried(workId, runnerId, repo, service, {
        method: 'GET',
        path: '/info/refs',
        search: `?service=${service}`,
        headers: request.headers,
        body: null,
      }),
      response,
    );
  }

  @Post(':service')
  async pack(
    @Param('workId') workId: string,
    @Param('repo') repo: string,
    @Param('service') service: string,
    @CurrentMachine() runnerId: string,
    @Req() request: GitIncoming,
    @Res() response: GitOutgoing,
  ): Promise<void> {
    if (!isGitService(service)) {
      throw new NotFoundException();
    }

    await this.answer(
      await this.carried(workId, runnerId, repo, service, {
        method: 'POST',
        path: `/${service}`,
        search: '',
        headers: request.headers,
        body: request,
      }),
      response,
    );
  }

  private carried(
    workId: string,
    runnerId: string,
    repo: string,
    service: GitService,
    call: CarryGitCallCommand['call'],
  ): Promise<GitAnswerDto | null> {
    return this.commandBus.execute(
      new CarryGitCallCommand(workId, runnerId, repo, service, call),
    );
  }

  private async answer(
    answered: GitAnswerDto | null,
    response: GitOutgoing,
  ): Promise<void> {
    if (!answered) {
      throw new NotFoundException('this run works no repository');
    }

    await writeGitAnswer(answered, response);
  }
}
