import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import { ApiExcludeController } from '@nestjs/swagger';
import { AcceptsLargeBody } from '@platform/http/decorators/accepts-large-body.decorator';
import { CurrentMachine } from '@platform/http/decorators/current-machine.decorator';
import { MachineOnly } from '@platform/http/decorators/machine-only.decorator';
import { CarryGitCallCommand } from '@work/application/commands/carry-git-call.command';
import { TellPushFilesCommand } from '@work/application/commands/tell-push-files.command';
import type {
  GitAnswerDto,
  GitService,
} from '@work/application/dto/git-call.dto';
import type { WantedPushFilesDto } from '@work/application/dto/push-files.dto';
import { WantedPushFilesQuery } from '@work/application/queries/wanted-push-files.query';
import {
  TellPushFilesRequestDto,
  WantedPushFilesRequestDto,
} from '@work/presentation/http/dto/push-files.request.dto';
import {
  type GitIncoming,
  type GitOutgoing,
  isGitService,
  writeGitAnswer,
} from '@work/presentation/http/git-answer';
import {
  pushedRefsInput,
  pushFilesInput,
} from '@work/presentation/http/mappers/push-files-input';

@ApiExcludeController()
@Controller('git/:workId/:repo')
@MachineOnly()
export class GitController {
  constructor(
    private readonly commandBus: CommandBus,
    private readonly queryBus: QueryBus,
  ) {}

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

  /** Which branches of a push the runner lists the files of before it sends the push. */
  @Post('push/wanted')
  @HttpCode(HttpStatus.OK)
  async wantedFiles(
    @Param('workId') workId: string,
    @Param('repo') repo: string,
    @CurrentMachine() runnerId: string,
    @Body() body: WantedPushFilesRequestDto,
  ): Promise<{ lists: readonly WantedPushFilesDto[] }> {
    return {
      lists: await this.queryBus.execute<
        WantedPushFilesQuery,
        readonly WantedPushFilesDto[]
      >(
        new WantedPushFilesQuery(workId, runnerId, repo, pushedRefsInput(body)),
      ),
    };
  }

  /** Answers once the hooks of the team have said whether the push may go on. */
  @AcceptsLargeBody()
  @Post('push/files')
  @HttpCode(HttpStatus.NO_CONTENT)
  async tellFiles(
    @Param('workId') workId: string,
    @Param('repo') repo: string,
    @CurrentMachine() runnerId: string,
    @Body() body: TellPushFilesRequestDto,
  ): Promise<void> {
    await this.commandBus.execute(
      new TellPushFilesCommand(workId, runnerId, repo, pushFilesInput(body)),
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
