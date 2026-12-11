import {
  BadRequestException,
  Controller,
  Get,
  Headers,
  NotFoundException,
  Param,
  Post,
  Query,
  Req,
  Res,
  UnauthorizedException,
} from '@nestjs/common';
import { CommandBus } from '@nestjs/cqrs';
import { ApiExcludeController } from '@nestjs/swagger';
import { bearerIn, TRUST_HEADER } from '@platform/http/bearer';
import { AllowAnonymous } from '@platform/http/decorators/allow-anonymous.decorator';
import { CarryBaseGitCallCommand } from '@work/application/commands/carry-base-git-call.command';
import type {
  BaseGitAnswerDto,
  GitCallDto,
  GitService,
} from '@work/application/dto/git-call.dto';
import {
  type GitIncoming,
  type GitOutgoing,
  isGitService,
  writeGitAnswer,
} from '@work/presentation/http/git-answer';

@ApiExcludeController()
@AllowAnonymous()
@Controller('hosts/bases/:id/git/:repo')
export class BaseGitController {
  constructor(private readonly commandBus: CommandBus) {}

  @Get('info/refs')
  async advertise(
    @Headers('authorization') authorization: string | undefined,
    @Headers(TRUST_HEADER) trust: string | undefined,
    @Param('id') id: string,
    @Param('repo') repo: string,
    @Query('service') service: string,
    @Req() request: GitIncoming,
    @Res() response: GitOutgoing,
  ): Promise<void> {
    if (!service || !isGitService(service)) {
      throw new BadRequestException('unsupported git service');
    }

    await this.answer(
      await this.carried(authorization, trust, id, repo, service, {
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
    @Headers('authorization') authorization: string | undefined,
    @Headers(TRUST_HEADER) trust: string | undefined,
    @Param('id') id: string,
    @Param('repo') repo: string,
    @Param('service') service: string,
    @Req() request: GitIncoming,
    @Res() response: GitOutgoing,
  ): Promise<void> {
    if (!isGitService(service)) {
      throw new NotFoundException();
    }

    await this.answer(
      await this.carried(authorization, trust, id, repo, service, {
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
    authorization: string | undefined,
    trust: string | undefined,
    id: string,
    repo: string,
    service: GitService,
    call: GitCallDto,
  ): Promise<BaseGitAnswerDto> {
    return this.commandBus.execute(
      new CarryBaseGitCallCommand(
        { bearer: bearerIn(authorization), trust },
        id,
        repo,
        service,
        call,
      ),
    );
  }

  private async answer(
    answered: BaseGitAnswerDto,
    response: GitOutgoing,
  ): Promise<void> {
    if (answered.outcome === 'unauthorized') {
      throw new UnauthorizedException(
        'Missing, rotated or unknown pool token, or a workload the trust does not match',
      );
    }

    if (answered.outcome === 'unknown') {
      throw new NotFoundException(
        'No base build of this pool or trust is fetching this repository',
      );
    }

    await writeGitAnswer(answered.answer, response);
  }
}
