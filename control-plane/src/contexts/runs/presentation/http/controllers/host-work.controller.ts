import {
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  Post,
  Put,
  Res,
  UnauthorizedException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import {
  ApiAcceptedResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiHeader,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
  ApiUnprocessableEntityResponse,
  ApiBody,
} from '@nestjs/swagger';
import { bearerIn, TRUST_HEADER } from '@platform/http/bearer';
import { AllowAnonymous } from '@platform/http/decorators/allow-anonymous.decorator';
import { InAudience } from '@platform/http/decorators/in-audience.decorator';
import { BASE_BUILD_LIMITS } from '@runners/application/contracts/base-build-limits.contract';
import {
  BuildBaseCommand,
  ReportBaseBuildCommand,
} from '@runs/application/commands/base-build.commands';
import {
  ClaimHostCallCommand,
  RecordHostCallResponseCommand,
} from '@runs/application/commands/host-call.commands';
import { ClaimHostWorkCommand } from '@runs/application/commands/runner.commands';
import { ForgetSnapshotRemovalCommand } from '@runs/application/commands/snapshot-removal.commands';
import type {
  FoundBaseBuildDto,
  OrderedBaseBuildDto,
} from '@runs/application/dto/base-build.dto';
import type { HarnessKeysDto } from '@runs/application/dto/harness-keys.dto';
import type {
  HostCallClaimDto,
  RecordHostCallResponseDto,
} from '@runs/application/dto/host-call.dto';
import type { HostRequirementsDto } from '@runs/application/dto/host-requirements.dto';
import type { HostClaimDto } from '@runs/application/dto/host.dto';
import type {
  SnapshotRemovalsDto,
  ForgottenSnapshotRemovalDto,
} from '@runs/application/dto/snapshot-removal.dto';
import {
  BaseBuildQuery,
  SnapshotRemovalsQuery,
  HarnessKeysQuery,
  HostRequirementsQuery,
} from '@runs/application/queries/host.queries';
import {
  BuildBaseRequestDto,
  ReportBaseBuildRequestDto,
} from '@runs/presentation/http/dto/base-build.request.dto';
import { BaseBuildResponseDto } from '@runs/presentation/http/dto/base-build.response.dto';
import { HarnessKeysRequestDto } from '@runs/presentation/http/dto/egress.request.dto';
import { HarnessKeysResponseDto } from '@runs/presentation/http/dto/egress.response.dto';
import { HarnessProbeResponseDto } from '@runs/presentation/http/dto/harness-probe.response.dto';
import {
  ClaimHostCallRequestDto,
  RecordHostCallResponseRequestDto,
} from '@runs/presentation/http/dto/host-call.request.dto';
import { HostCallResponseDto } from '@runs/presentation/http/dto/host-call.response.dto';
import { ClaimHostWorkRequestDto } from '@runs/presentation/http/dto/host-claim.request.dto';
import {
  HostReleaseResponseDto,
  HostRequirementsResponseDto,
  RunnerReleaseResponseDto,
} from '@runs/presentation/http/dto/host-requirements.response.dto';
import { HostWorkingCopiesResponseDto } from '@runs/presentation/http/dto/host-working-copies.response.dto';
import { HostClaimResponseDto } from '@runs/presentation/http/dto/host.response.dto';
import {
  ClaimedWorkResponseDto,
  WarmBaseResponseDto,
  WarmCheckoutResponseDto,
  WarmSandboxResponseDto,
} from '@runs/presentation/http/dto/runner.response.dto';
import { SnapshotRemovalsResponseDto } from '@runs/presentation/http/dto/snapshot-removal.response.dto';
import { ClaimedWorkHttpMapper } from '@runs/presentation/http/mappers/claimed-work.http.mapper';
import { EgressSecretsHttpMapper } from '@runs/presentation/http/mappers/egress-secrets.http.mapper';
import { HostCallResponseHttpMapper } from '@runs/presentation/http/mappers/host-call-response.http.mapper';
import { nonEmpty } from '@shared-kernel/domain/non-empty';

interface Answerable {
  status(code: number): unknown;
}

const textOrNull = (value: unknown, field: string): string | null => {
  if (value === undefined || value === null) {
    return null;
  }

  if (typeof value !== 'string') {
    throw new UnprocessableEntityException(`${field} must be text or null`);
  }

  return value;
};

const text = (value: unknown, field: string): string => {
  if (typeof value !== 'string') {
    throw new UnprocessableEntityException(`${field} must be text`);
  }

  return value;
};

const millisecondsOrNull = (value: unknown, field: string): number | null => {
  if (value === undefined || value === null) {
    return null;
  }

  if (typeof value !== 'number') {
    throw new UnprocessableEntityException(`${field} must be a number or null`);
  }

  return value;
};

const outcomeOf = (value: unknown): 'built' | 'failed' => {
  if (value !== 'built' && value !== 'failed') {
    throw new UnprocessableEntityException('outcome must be built or failed');
  }

  return value;
};

const timingsOf = (body: ReportBaseBuildRequestDto | undefined) => {
  const timings: unknown = body?.timings;

  if (
    timings !== undefined &&
    (typeof timings !== 'object' || timings === null)
  ) {
    throw new UnprocessableEntityException('timings must be an object');
  }

  return {
    open: millisecondsOrNull(body?.timings?.openMs, 'timings.openMs'),
    warm: millisecondsOrNull(body?.timings?.warmMs, 'timings.warmMs'),
    snapshot: millisecondsOrNull(
      body?.timings?.snapshotMs,
      'timings.snapshotMs',
    ),
    close: millisecondsOrNull(body?.timings?.closeMs, 'timings.closeMs'),
  };
};

const UNAUTHORIZED =
  'Missing, rotated or unknown pool token, or a workload the trust does not match';

@ApiTags('runners')
@ApiBearerAuth()
@ApiHeader({
  name: 'Spotlight-Trust',
  required: false,
  description:
    'The runner trust to claim through; the bearer is then the workload’s token',
})
@ApiUnauthorizedResponse({ description: UNAUTHORIZED })
@AllowAnonymous()
@InAudience('hosts')
@Controller('hosts')
export class HostWorkController {
  constructor(
    private readonly commandBus: CommandBus,
    private readonly queryBus: QueryBus,
  ) {}

  @Get('requirements')
  @ApiOperation({
    operationId: 'hostRequirements',
    summary:
      'Which runner images a host should serve, what to look for in them, and how new their runner must be',
  })
  @ApiOkResponse({ type: HostRequirementsResponseDto })
  async requirements(
    @Headers('authorization') authorization: string | undefined,
    @Headers(TRUST_HEADER) trust: string | undefined,
  ): Promise<HostRequirementsResponseDto> {
    const required = await this.queryBus.execute<
      HostRequirementsQuery,
      HostRequirementsDto | null
    >(new HostRequirementsQuery({ bearer: bearerIn(authorization), trust }));

    if (!required) {
      throw new UnauthorizedException(UNAUTHORIZED);
    }

    return new HostRequirementsResponseDto(
      new HostReleaseResponseDto(required.hostRelease, required.hostMinimum),
      new RunnerReleaseResponseDto(required.runnerMinimum),
      required.harnesses.map(
        (harness) =>
          new HarnessProbeResponseDto(
            harness.id,
            harness.executable,
            harness.discovery,
            harness.versionProbe,
          ),
      ),
      required.images,
      required.harnessKeys,
      HostWorkingCopiesResponseDto.of(required.workingCopies),
    );
  }

  @Post('harness-keys')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    operationId: 'fetchHarnessKeys',
    summary:
      'The harness keys of the host’s workspace, for the egress of its image probe',
    description:
      'Called by a host before it probes an image for models, with the credential it claims runs with. The response holds each harness key that the workspace holds as a secret, for each host it is bound to. Each value comes back sealed to the recipient, bound to an empty run id. Spotlight grants nothing to a run.',
  })
  @ApiOkResponse({ type: HarnessKeysResponseDto })
  @ApiUnprocessableEntityResponse({
    description: 'The recipient is not an X25519 public key',
  })
  @ApiBody({ type: HarnessKeysRequestDto })
  async harnessKeys(
    @Headers('authorization') authorization: string | undefined,
    @Headers(TRUST_HEADER) trust: string | undefined,
    @Body() body: HarnessKeysRequestDto | undefined,
  ): Promise<HarnessKeysResponseDto> {
    const fetched = await this.queryBus.execute<
      HarnessKeysQuery,
      HarnessKeysDto
    >(
      new HarnessKeysQuery(
        { bearer: bearerIn(authorization), trust },
        typeof body?.recipient === 'string' ? body.recipient : '',
      ),
    );

    if (fetched.outcome === 'unauthorized') {
      throw new UnauthorizedException(UNAUTHORIZED);
    }

    return EgressSecretsHttpMapper.toHarnessKeysResponse(fetched);
  }

  @Get('snapshot-removals')
  @ApiOperation({
    operationId: 'listSnapshotRemovals',
    summary:
      'The snapshots of removed archives that a host of this pool or trust deletes from its store',
    description:
      'Spotlight cannot reach the store of the hosts’ working copy hook, so a host of the store deletes the snapshot of each removed archive, then forgets the removal. Lists only the removals of the host’s workspace and store, oldest first, at most 100 at a time.',
  })
  @ApiOkResponse({ type: SnapshotRemovalsResponseDto })
  async snapshotRemovals(
    @Headers('authorization') authorization: string | undefined,
    @Headers(TRUST_HEADER) trust: string | undefined,
  ): Promise<SnapshotRemovalsResponseDto> {
    const listed = await this.queryBus.execute<
      SnapshotRemovalsQuery,
      SnapshotRemovalsDto
    >(new SnapshotRemovalsQuery({ bearer: bearerIn(authorization), trust }));

    if (listed.outcome === 'unauthorized') {
      throw new UnauthorizedException(UNAUTHORIZED);
    }

    return new SnapshotRemovalsResponseDto(listed.store, listed.removals);
  }

  @Delete('snapshot-removals/:archiveId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    operationId: 'forgetSnapshotRemoval',
    summary: 'Say the snapshot of a removed archive is deleted from the store',
  })
  @ApiNoContentResponse()
  @ApiNotFoundResponse({
    description:
      'No such removal in the workspace and store of the host’s pool or trust',
  })
  async forgetSnapshotRemoval(
    @Headers('authorization') authorization: string | undefined,
    @Headers(TRUST_HEADER) trust: string | undefined,
    @Param('archiveId') archiveId: string,
  ): Promise<void> {
    const forgotten = await this.commandBus.execute<
      ForgetSnapshotRemovalCommand,
      ForgottenSnapshotRemovalDto
    >(
      new ForgetSnapshotRemovalCommand(
        { bearer: bearerIn(authorization), trust },
        archiveId,
      ),
    );

    if (forgotten.outcome === 'unauthorized') {
      throw new UnauthorizedException(UNAUTHORIZED);
    }

    if (forgotten.outcome === 'unknown') {
      throw new NotFoundException();
    }
  }

  @Post('bases')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({
    operationId: 'buildBase',
    summary:
      'Order a base: a snapshot in the store of the pool or trust of a line’s repositories, cloned and set up',
    description:
      'A host of the same pool or trust takes the order like a warm sandbox of the line: it opens the working copy from `from`, or an empty one, clones the line’s repositories from its mirrors and runs their setup, then snapshots the working copy as `name` and reports the build. A failed setup fails the build. Poll GET /api/hosts/bases/{id} for the outcome.',
  })
  @ApiAcceptedResponse({ type: BaseBuildResponseDto })
  @ApiUnprocessableEntityResponse({
    description: `The pool or trust keeps no store, the workspace has no such line, the line keeps its working copies elsewhere or has no repositories, name or from is not a snapshot name, name starts with spotlight-, from is the same as name, a build of name is already running, or a base of name was built in the same store in the last ${BASE_BUILD_LIMITS.nameReuse}`,
  })
  @ApiBody({ type: BuildBaseRequestDto })
  async buildBase(
    @Headers('authorization') authorization: string | undefined,
    @Headers(TRUST_HEADER) trust: string | undefined,
    @Body() body: BuildBaseRequestDto | undefined,
  ): Promise<BaseBuildResponseDto> {
    const ordered = await this.commandBus.execute<
      BuildBaseCommand,
      OrderedBaseBuildDto
    >(
      new BuildBaseCommand(
        { bearer: bearerIn(authorization), trust },
        text(body?.line, 'line'),
        text(body?.name, 'name'),
        textOrNull(body?.from, 'from'),
      ),
    );

    if (ordered.outcome === 'unauthorized') {
      throw new UnauthorizedException(UNAUTHORIZED);
    }

    return new BaseBuildResponseDto(ordered.build);
  }

  @Get('bases/:id')
  @ApiOperation({
    operationId: 'readBaseBuild',
    summary: 'A base build that this pool or trust ordered',
  })
  @ApiOkResponse({ type: BaseBuildResponseDto })
  @ApiNotFoundResponse({
    description: 'No such build ordered through the host’s pool or trust',
  })
  async readBaseBuild(
    @Headers('authorization') authorization: string | undefined,
    @Headers(TRUST_HEADER) trust: string | undefined,
    @Param('id') id: string,
  ): Promise<BaseBuildResponseDto> {
    const found = await this.queryBus.execute<
      BaseBuildQuery,
      FoundBaseBuildDto
    >(new BaseBuildQuery({ bearer: bearerIn(authorization), trust }, id));

    if (found.outcome === 'unauthorized') {
      throw new UnauthorizedException(UNAUTHORIZED);
    }

    if (found.outcome === 'unknown') {
      throw new NotFoundException();
    }

    return new BaseBuildResponseDto(found.build);
  }

  @Put('bases/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    operationId: 'reportBaseBuild',
    summary: 'Say whether the host made the snapshot of a base build',
    description:
      'The host the build is placed on reports it once the snapshot is made and the working copy is closed, or once a step failed. Spotlight then drains the sandbox.',
  })
  @ApiNoContentResponse()
  @ApiNotFoundResponse({
    description:
      'No such build ordered through the host’s pool or trust, or one that is not placed on the host the report names',
  })
  @ApiConflictResponse({ description: 'The build is already built or failed' })
  @ApiBody({ type: ReportBaseBuildRequestDto })
  async reportBaseBuild(
    @Headers('authorization') authorization: string | undefined,
    @Headers(TRUST_HEADER) trust: string | undefined,
    @Param('id') id: string,
    @Body() body: ReportBaseBuildRequestDto | undefined,
  ): Promise<void> {
    const reported = await this.commandBus.execute<
      ReportBaseBuildCommand,
      FoundBaseBuildDto
    >(
      new ReportBaseBuildCommand(
        { bearer: bearerIn(authorization), trust },
        id,
        text(body?.host, 'host'),
        outcomeOf(body?.outcome),
        textOrNull(body?.error, 'error'),
        timingsOf(body),
      ),
    );

    if (reported.outcome === 'unauthorized') {
      throw new UnauthorizedException(UNAUTHORIZED);
    }

    if (reported.outcome === 'unknown') {
      throw new NotFoundException();
    }
  }

  @Post('claim')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    operationId: 'claimHostWork',
    summary:
      'Long-poll for one run, check or push diff, assigned with a one-run runner’s credential, or for a sandbox to start with no run',
    description:
      'Each claim starts a one-run runner through the pool or trust. The host passes its credential into the sandbox and never its own; the runner there carries it on every later call. A run of a working copy key that a ready sandbox keeps goes only to that sandbox: its host claims it with `sandbox`, and the run reuses the sandbox. Other runs start a new sandbox. When no run waits, the claim can start a requested sandbox with no run (`work.kind` is `sandbox`): it restores the newest archive of its working copy key and waits for runs. A warm sandbox (`work.warm`) has no key: the host clones the line’s repositories from its mirrors and runs their setup, then claims with `sandbox` like any live sandbox, and a task’s first run on that line is claimed into it.',
  })
  @ApiOkResponse({ type: HostClaimResponseDto })
  @ApiConflictResponse({
    description:
      'The host has not reported through this pool or trust (`host-unreported`), is on a release older than the host minimum (`host-outdated`), or has not reported that it supports the image it claims for (`image-unreported`)',
  })
  @ApiNoContentResponse({
    description:
      'Nothing waits for this pool or trust yet, or the pool is at maxRuns',
  })
  @ApiBody({ type: ClaimHostWorkRequestDto })
  async claim(
    @Headers('authorization') authorization: string | undefined,
    @Headers(TRUST_HEADER) trust: string | undefined,
    @Body() body: ClaimHostWorkRequestDto | undefined,
    @Res({ passthrough: true }) response: Answerable,
  ): Promise<HostClaimResponseDto | undefined> {
    const claimed = await this.commandBus.execute<
      ClaimHostWorkCommand,
      HostClaimDto
    >(
      new ClaimHostWorkCommand(
        { bearer: bearerIn(authorization), trust },
        body?.host ?? '',
        body?.image ?? '',
        nonEmpty(body?.sandbox) ? body.sandbox : null,
        nonEmpty(body?.sandboxDigest) ? body.sandboxDigest : null,
      ),
    );

    if (claimed.outcome === 'unauthorized') {
      throw new UnauthorizedException(UNAUTHORIZED);
    }

    if (claimed.outcome === 'host-unreported') {
      throw new ConflictException({
        reason: 'host-unreported',
        message:
          'This host has not reported through this pool or trust. Please send a heartbeat first.',
      });
    }

    if (claimed.outcome === 'host-outdated') {
      throw new ConflictException({
        reason: 'host-outdated',
        message: `This host is on release ${claimed.release}. Minimum release required: ${claimed.minimum}. Update it with: spotlight update`,
      });
    }

    if (claimed.outcome === 'image-unreported') {
      throw new ConflictException({
        reason: 'image-unreported',
        message:
          'This host has not reported that it supports that image. Please send a heartbeat that reports the image first.',
      });
    }

    if (claimed.outcome === 'nothing') {
      response.status(HttpStatus.NO_CONTENT);
      return undefined;
    }

    if (claimed.outcome === 'sandbox') {
      return new HostClaimResponseDto({
        runnerId: null,
        token: null,
        egressToken: null,
        sandboxId: claimed.sandboxId,
        sandboxToken: claimed.sandboxToken,
        allowedHosts: claimed.allowedHosts,
        reused: false,
        workingCopies: HostWorkingCopiesResponseDto.of(claimed.workingCopies),
        work: new ClaimedWorkResponseDto(
          'sandbox',
          null,
          null,
          claimed.warm
            ? new WarmSandboxResponseDto(
                claimed.warm.line,
                claimed.warm.checkouts.map(
                  (each) => new WarmCheckoutResponseDto(each.path, each.setup),
                ),
                claimed.warm.base
                  ? new WarmBaseResponseDto(
                      claimed.warm.base.name,
                      claimed.warm.base.from,
                    )
                  : null,
              )
            : null,
        ),
      });
    }

    return new HostClaimResponseDto({
      runnerId: claimed.runnerId,
      token: claimed.token,
      egressToken: claimed.egressToken,
      sandboxId: claimed.sandboxId,
      sandboxToken: claimed.sandboxToken,
      allowedHosts: [],
      reused: claimed.reused,
      workingCopies: HostWorkingCopiesResponseDto.of(claimed.workingCopies),
      work: ClaimedWorkHttpMapper.toResponse(claimed.work),
    });
  }

  @Post('calls/claim')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    operationId: 'claimHostCall',
    summary:
      'Long-poll for one call that a hook requested, to send from inside the host’s network',
    description:
      'Assigns the oldest call waiting for this pool’s or trust’s workspace that has not expired. The host sends it once and records the response.',
  })
  @ApiOkResponse({ type: HostCallResponseDto })
  @ApiNoContentResponse({
    description: 'No call waits for this pool’s or trust’s workspace',
  })
  @ApiConflictResponse({
    description:
      'The host has not reported through this pool or trust (`host-unreported`)',
  })
  @ApiBody({ type: ClaimHostCallRequestDto })
  async claimCall(
    @Headers('authorization') authorization: string | undefined,
    @Headers(TRUST_HEADER) trust: string | undefined,
    @Body() body: ClaimHostCallRequestDto | undefined,
    @Res({ passthrough: true }) response: Answerable,
  ): Promise<HostCallResponseDto | undefined> {
    const claimed = await this.commandBus.execute<
      ClaimHostCallCommand,
      HostCallClaimDto
    >(
      new ClaimHostCallCommand(
        { bearer: bearerIn(authorization), trust },
        body?.host ?? '',
      ),
    );

    if (claimed.outcome === 'unauthorized') {
      throw new UnauthorizedException(UNAUTHORIZED);
    }

    if (claimed.outcome === 'host-unreported') {
      throw new ConflictException({
        reason: 'host-unreported',
        message:
          'This host has not reported through this pool or trust. Please send a heartbeat first.',
      });
    }

    if (claimed.outcome === 'nothing') {
      response.status(HttpStatus.NO_CONTENT);
      return undefined;
    }

    const { call } = claimed;

    return new HostCallResponseDto(
      call.id,
      call.method,
      call.url,
      call.headers,
      call.body,
      call.timeoutMs,
      call.secretsToken,
    );
  }

  @Post('calls/:id/response')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    operationId: 'recordHostCallResponse',
    summary: 'Record the response to a claimed call',
  })
  @ApiNoContentResponse({ description: 'Spotlight recorded the response' })
  @ApiNotFoundResponse({
    description: 'No such call waits for this pool’s or trust’s workspace',
  })
  @ApiConflictResponse({
    description:
      'The call already has a response, expired before it got a response, or was never claimed (`call-completed`), or another host claimed it (`not-this-hosts-call`)',
  })
  async recordResponse(
    @Headers('authorization') authorization: string | undefined,
    @Headers(TRUST_HEADER) trust: string | undefined,
    @Param('id') id: string,
    @Body() body: RecordHostCallResponseRequestDto,
  ): Promise<void> {
    const answered = await this.commandBus.execute<
      RecordHostCallResponseCommand,
      RecordHostCallResponseDto
    >(
      new RecordHostCallResponseCommand(
        { bearer: bearerIn(authorization), trust },
        id,
        HostCallResponseHttpMapper.toSent(body),
      ),
    );

    if (answered.outcome === 'unauthorized') {
      throw new UnauthorizedException(UNAUTHORIZED);
    }

    if (answered.outcome === 'unknown') {
      throw new NotFoundException(
        `Network call ${id} does not exist for this host.`,
      );
    }

    if (answered.outcome === 'not-theirs') {
      throw new ConflictException({
        reason: 'not-this-hosts-call',
        message: `Another host claimed network call ${id}.`,
      });
    }

    if (answered.outcome === 'completed') {
      throw new ConflictException({
        reason: 'call-completed',
        message: answered.reason,
      });
    }
  }
}
