import {
  Body,
  ConflictException,
  Controller,
  Headers,
  HttpCode,
  HttpStatus,
  Post,
  UnauthorizedException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
  ApiUnprocessableEntityResponse,
  ApiBody,
} from '@nestjs/swagger';
import { bearerIn } from '@platform/http/bearer';
import { AllowAnonymous } from '@platform/http/decorators/allow-anonymous.decorator';
import { InAudience } from '@platform/http/decorators/in-audience.decorator';
import {
  FetchRunSecretsCommand,
  FetchSharedRunSecretsCommand,
  RecordEgressConnectionsCommand,
  RecordEgressRefusalCommand,
} from '@runs/application/commands/egress.commands';
import type {
  EgressActiveRunsDto,
  EgressAuthorizationDto,
} from '@runs/application/dto/egress-authorization.dto';
import type { EgressConnectionsRecordedDto } from '@runs/application/dto/egress-connections.dto';
import type { EgressSecretsDto } from '@runs/application/dto/egress-secrets.dto';
import {
  ActiveRunsQuery,
  AuthorizeRunnerQuery,
} from '@runs/application/queries/egress.queries';
import {
  AuthorizeRunnerRequestDto,
  CheckActiveRunsRequestDto,
  FetchRunSecretsRequestDto,
  RecordEgressConnectionsRequestDto,
} from '@runs/presentation/http/dto/egress.request.dto';
import {
  EgressActiveRunsResponseDto,
  EgressAuthorizationResponseDto,
  EgressSecretsResponseDto,
} from '@runs/presentation/http/dto/egress.response.dto';
import { EgressSecretsHttpMapper } from '@runs/presentation/http/mappers/egress-secrets.http.mapper';

const UNAUTHORIZED =
  'Missing or unknown egress token, or its runner no longer has a lease on work';

const tooMany = (max: number, what: string): string =>
  `The request has more than ${max} ${what}. Please send at most ${max} in one request.`;

const WAITING =
  'The runner of this proxy credential has no lease on a run yet. Please fetch the secrets again after it claims one';

const texts = (value: unknown): readonly string[] =>
  Array.isArray(value)
    ? value.filter((each): each is string => typeof each === 'string')
    : [];

interface SentRecord {
  readonly proxyCredential?: unknown;
  readonly host?: unknown;
  readonly port?: unknown;
  readonly bytesOut?: unknown;
  readonly bytesIn?: unknown;
  readonly ms?: unknown;
  readonly outcome?: unknown;
  readonly status?: unknown;
  readonly reason?: unknown;
  readonly at?: unknown;
}

const isRecord = ({
  proxyCredential,
  host,
  port,
  bytesOut,
  bytesIn,
  ms,
  outcome,
  status,
  reason,
  at,
}: SentRecord): boolean =>
  typeof proxyCredential === 'string' &&
  typeof host === 'string' &&
  typeof port === 'number' &&
  typeof bytesOut === 'number' &&
  typeof bytesIn === 'number' &&
  typeof ms === 'number' &&
  typeof outcome === 'string' &&
  (status === undefined || typeof status === 'number') &&
  (reason === undefined || typeof reason === 'string') &&
  typeof at === 'string';

const records = (
  value: unknown,
): RecordEgressConnectionsRequestDto['records'] => {
  const sent: unknown[] = Array.isArray(value) ? value : [];

  return sent.filter(
    (each): each is RecordEgressConnectionsRequestDto['records'][number] =>
      typeof each === 'object' && each !== null && isRecord(each),
  );
};

@ApiTags('runners')
@ApiBearerAuth()
@ApiUnauthorizedResponse({ description: UNAUTHORIZED })
@AllowAnonymous()
@InAudience('hosts')
@Controller('egress')
export class EgressController {
  constructor(
    private readonly commandBus: CommandBus,
    private readonly queryBus: QueryBus,
  ) {}

  @Post('secrets')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    operationId: 'fetchRunSecrets',
    summary:
      'The secrets that egress injects into the run’s requests, for their bound hosts',
    description:
      'Called by an egress sidecar with the credential its host was handed for this run alone, or by a shared egress with its egress token and the run proxy credential the runner presented. Each call grants the secrets that egress injects for the run. Each value comes back sealed to the recipient.',
  })
  @ApiOkResponse({ type: EgressSecretsResponseDto })
  @ApiUnprocessableEntityResponse({
    description: 'The recipient is not an X25519 public key',
  })
  @ApiConflictResponse({ description: WAITING })
  @ApiBody({ type: FetchRunSecretsRequestDto })
  async fetchRunSecrets(
    @Headers('authorization') authorization: string | undefined,
    @Body() body: FetchRunSecretsRequestDto | undefined,
  ): Promise<EgressSecretsResponseDto> {
    const token = bearerIn(authorization);
    const recipient = typeof body?.recipient === 'string' ? body.recipient : '';
    const fetched = await this.commandBus.execute<
      FetchRunSecretsCommand | FetchSharedRunSecretsCommand,
      EgressSecretsDto
    >(
      typeof body?.proxyCredential === 'string'
        ? new FetchSharedRunSecretsCommand(
            token,
            body.proxyCredential,
            recipient,
          )
        : new FetchRunSecretsCommand(token, recipient),
    );

    if (fetched.outcome === 'unauthorized') {
      throw new UnauthorizedException(UNAUTHORIZED);
    }

    if (fetched.outcome === 'waiting') {
      throw new ConflictException(WAITING);
    }

    return EgressSecretsHttpMapper.toResponse(fetched);
  }

  @Post('authorize')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    operationId: 'authorizeRunner',
    summary:
      'Whether a shared egress may serve the runner that presented a run proxy credential',
    description:
      'Called by a shared egress with its egress token. Before the runner has a run, the egress allows it to connect only to the control plane.',
  })
  @ApiOkResponse({ type: EgressAuthorizationResponseDto })
  @ApiBody({ type: AuthorizeRunnerRequestDto })
  async authorize(
    @Headers('authorization') authorization: string | undefined,
    @Body() body: AuthorizeRunnerRequestDto | undefined,
  ): Promise<EgressAuthorizationResponseDto> {
    const token = bearerIn(authorization);
    const proxyCredential =
      typeof body?.proxyCredential === 'string' ? body.proxyCredential : '';
    const authorized = await this.queryBus.execute<
      AuthorizeRunnerQuery,
      EgressAuthorizationDto
    >(new AuthorizeRunnerQuery(token, proxyCredential));

    if (authorized.outcome === 'unauthorized') {
      await this.commandBus.execute<RecordEgressRefusalCommand, void>(
        new RecordEgressRefusalCommand(token, proxyCredential),
      );
      throw new UnauthorizedException(UNAUTHORIZED);
    }

    return new EgressAuthorizationResponseDto(
      authorized.runnerId,
      authorized.workspaceId,
      authorized.controlPlaneHost,
      authorized.controlPlanePort,
      authorized.extraAllowedHosts,
    );
  }

  @Post('active-runs')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    operationId: 'checkActiveRuns',
    summary: 'The runs of a shared egress that their runners still lease',
    description:
      'Called by each node of a shared egress about every 30 seconds. The node evicts the secrets of every run that is not in the response.',
  })
  @ApiOkResponse({ type: EgressActiveRunsResponseDto })
  @ApiUnprocessableEntityResponse({
    description: 'The request has more than 500 proxy credentials',
  })
  @ApiBody({ type: CheckActiveRunsRequestDto })
  async checkActiveRuns(
    @Headers('authorization') authorization: string | undefined,
    @Body() body: CheckActiveRunsRequestDto | undefined,
  ): Promise<EgressActiveRunsResponseDto> {
    const checked = await this.queryBus.execute<
      ActiveRunsQuery,
      EgressActiveRunsDto
    >(
      new ActiveRunsQuery(
        bearerIn(authorization),
        texts(body?.proxyCredentials),
      ),
    );

    if (checked.outcome === 'unauthorized') {
      throw new UnauthorizedException(UNAUTHORIZED);
    }

    if (checked.outcome === 'too-many') {
      throw new UnprocessableEntityException(
        tooMany(checked.max, 'proxy credentials'),
      );
    }

    return new EgressActiveRunsResponseDto(checked.active);
  }

  @Post('connections')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    operationId: 'recordEgressConnections',
    summary: 'Records the connections a shared egress made for its runs',
    description:
      'Called by a shared egress with its egress token. Spotlight stores each record with its run for 30 days. It stores a record only when the run still names the runner of the proxy credential, and that runner is active, or ended at most 2 minutes before.',
  })
  @ApiNoContentResponse({ description: 'Spotlight accepted the records' })
  @ApiUnprocessableEntityResponse({
    description: 'The request has more than 2000 records',
  })
  @ApiBody({ type: RecordEgressConnectionsRequestDto })
  async connections(
    @Headers('authorization') authorization: string | undefined,
    @Body() body: RecordEgressConnectionsRequestDto | undefined,
  ): Promise<void> {
    const recorded = await this.commandBus.execute<
      RecordEgressConnectionsCommand,
      EgressConnectionsRecordedDto
    >(
      new RecordEgressConnectionsCommand(
        bearerIn(authorization),
        records(body?.records),
      ),
    );

    if (recorded.outcome === 'unauthorized') {
      throw new UnauthorizedException(UNAUTHORIZED);
    }

    if (recorded.outcome === 'too-many') {
      throw new UnprocessableEntityException(tooMany(recorded.max, 'records'));
    }
  }
}
