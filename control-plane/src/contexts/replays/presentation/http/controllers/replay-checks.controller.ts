import {
  Body,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Res,
} from '@nestjs/common';
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import {
  ApiBody,
  ApiHeader,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiResponse,
} from '@nestjs/swagger';
import { CurrentActor } from '@platform/http/decorators/current-actor.decorator';
import { CurrentPrincipal } from '@platform/http/decorators/current-principal.decorator';
import { InAudience } from '@platform/http/decorators/in-audience.decorator';
import {
  ApiProblemResponse,
  ConventionalApiController,
} from '@platform/http/resources/conventional-api';
import { IdempotencyKeyHeader } from '@platform/http/resources/idempotency-key.decorator';
import { ProblemException } from '@platform/http/resources/problem.exception';
import {
  IDEMPOTENCY_KEY_HEADER,
  IDEMPOTENT_REPLAY_HEADER,
} from '@platform/http/resources/resource-headers';
import {
  respondCreated,
  respondUpdated,
} from '@platform/http/resources/resource-responses';
import { StartReplayCheckCommand } from '@replays/application/commands/start-replay-check.command';
import { StopReplayCheckCommand } from '@replays/application/commands/stop-replay-check.command';
import type { ReplayCheckDto } from '@replays/application/dto/replay-checks.dto';
import type {
  ChangedDependency,
  CheckCeilingTooLow,
  NoRunsToReplay,
  NotNewestPush,
  ReplayCheckStartedOutcome,
} from '@replays/application/dto/replay-outcomes.dto';
import { ReadReplayCheckQuery } from '@replays/application/queries/read-replay-check.query';
import type { Money } from '@replays/domain/value-objects/money.vo';
import {
  changedIn,
  fieldsOf,
  referenceIn,
  repeatsIn,
  textAt,
} from '@replays/presentation/http/controllers/requests';
import {
  CeilingTooLowProblemResponseDto,
  problemRaiseOf,
} from '@replays/presentation/http/dto/ceiling-raise.response.dto';
import {
  ReplayCheckResponseDto,
  StartReplayCheckRequestDto,
} from '@replays/presentation/http/dto/replay-checks.response.dto';
import type { ResourceUpdated } from '@shared-kernel/application/dto/resource-outcomes.dto';
import type { Actor } from '@shared-kernel/domain/value-objects/actor.vo';
import type { Principal } from '@shared-kernel/domain/value-objects/principal.vo';

const KIND = 'replay check';

interface Answerable {
  status(code: number): unknown;
}

const nothingToReplay = (scoringPinnedToLive: readonly string[]): never => {
  throw ProblemException.of({
    slug: 'nothing-to-replay',
    title: 'Planned station runs the same as the live one',
    status: HttpStatus.CONFLICT,
    detail:
      scoringPinnedToLive.length > 0
        ? `There is nothing to replay. A check pins these changed fields to their live values: ${scoringPinnedToLive.join(', ')}`
        : 'There is nothing to replay. The plan changes nothing that affects how the station’s runs go.',
  });
};

const DEPENDENCY_NAMES: Readonly<Record<ChangedDependency['kind'], string>> = {
  secret: 'secret',
  skill: 'skill',
  'harness-profile': 'harness profile',
  integration: 'integration',
  hook: 'hook',
};

const dependencyChanged = (changed: readonly ChangedDependency[]): never => {
  throw ProblemException.of({
    slug: 'dependency-changed',
    title: 'Plan also changes what the station depends on',
    status: HttpStatus.CONFLICT,
    detail: `Spotlight cannot decide this change. The plan also changes ${changed.map((each) => `${DEPENDENCY_NAMES[each.kind]} ${each.key}`).join(', ')}, which the station depends on, and a replay uses only the live ones.`,
  });
};

const noRunsToReplay = ({ stationKey, set }: NoRunsToReplay): never => {
  throw ProblemException.of({
    slug: 'no-runs-to-replay',
    title: 'Station has no runs to replay yet',
    status: HttpStatus.CONFLICT,
    detail:
      set === 'none'
        ? `Station ${stationKey} has no replay set yet. Spotlight keeps one after a run of the station ends.`
        : `Station ${stationKey} has no runs in its replay set yet.`,
  });
};

// Names the problems a client knows beyond those of the first CLI.
const KNOWN_PROBLEMS_HEADER = 'Spotlight-Known-Problems';
const NOT_NEWEST_PUSH = 'not-newest-push';

// A CLI from before this problem fails on a type it does not know. It ends undecided on no-runs-to-replay and prints the detail, so it gets that type.
const notNewestPush = (
  { commit, pullRequest }: NotNewestPush,
  known: string | undefined,
): never => {
  const isKnown = (known ?? '')
    .split(',')
    .some((each) => each.trim() === NOT_NEWEST_PUSH);

  throw ProblemException.of({
    slug: isKnown ? NOT_NEWEST_PUSH : 'no-runs-to-replay',
    title: 'Commit is not the newest push of its pull request',
    status: HttpStatus.CONFLICT,
    detail: `Commit ${commit?.slice(0, 7)} is not the newest push of PR #${pullRequest}. There is a newer push, so Spotlight started no check for this commit.`,
  });
};

const moneyText = ({ amount, currency }: Money): string =>
  `${amount.toFixed(2)} ${currency}`;

const ceilingTooLow = ({
  ceiling,
  needed,
  judging,
  raise,
}: CheckCeilingTooLow): never => {
  const judged = judging
    ? ` That includes about ${moneyText(judging)} for judging.`
    : " Judging isn't priced yet.";

  throw ProblemException.of({
    slug: 'check-ceiling-too-low',
    title: 'Replay check ceiling too low',
    status: HttpStatus.CONFLICT,
    detail: raise
      ? `A check needs about ${moneyText(needed)}, over the ${moneyText(ceiling)} replay_check ceiling.`
      : `The line's replay_check ceiling of ${moneyText(ceiling)} cannot pay for the 5 paired tasks a check needs, about ${moneyText(needed)}.${judged}`,
    ...problemRaiseOf(raise),
  });
};

@InAudience('automation')
@ConventionalApiController('teams/:teamId', 'replays')
@ApiParam({ name: 'teamId', type: String })
@ApiProblemResponse(
  HttpStatus.NOT_FOUND,
  'No such team, station or check for this caller',
)
export class ReplayChecksController {
  constructor(
    private readonly queryBus: QueryBus,
    private readonly commandBus: CommandBus,
  ) {}

  @Post('replay-checks')
  @ApiOperation({
    operationId: 'startReplayCheck',
    summary:
      'Check a planned change of a station against the replay set that Spotlight keeps for the station, under the live line’s replay_check; a change already checked against the same live config answers its check',
  })
  @ApiHeader({
    name: IDEMPOTENCY_KEY_HEADER,
    required: true,
    description:
      'Unique per requested check; a retry with the same key and body answers the check the first attempt started, and starts nothing more, unless that check ended undecided at its ceiling and the line’s written replay_check ceiling is higher now, or a later push of its pull request replaced it and this commit is the pull request’s newest push again: it then starts one new check',
    schema: { type: 'string', maxLength: 255 },
  })
  @ApiHeader({
    name: KNOWN_PROBLEMS_HEADER,
    required: false,
    description:
      'The newer problem types the client knows, separated by commas. Without not-newest-push here, that problem comes as no-runs-to-replay with the same detail',
    schema: { type: 'string', example: NOT_NEWEST_PUSH },
  })
  @ApiBody({ type: StartReplayCheckRequestDto })
  @ApiResponse({
    status: HttpStatus.CREATED,
    description:
      'The check started, as a read returns it; or, on a retry with the same Idempotency-Key, the check that the first attempt returned',
    type: ReplayCheckResponseDto,
    headers: {
      [IDEMPOTENT_REPLAY_HEADER]: {
        description: 'true when this returns the result of an earlier attempt',
        schema: { type: 'string', enum: ['true'] },
      },
    },
  })
  @ApiOkResponse({
    type: ReplayCheckResponseDto,
    description:
      'The check this change already has against the same live config, set runs and threshold, while it runs, passed or failed; reused is true',
  })
  @ApiProblemResponse(
    HttpStatus.UNPROCESSABLE_ENTITY,
    'The planned station is not one the line takes, naming each problem',
  )
  @ApiProblemResponse(
    HttpStatus.CONFLICT,
    'The line has no replay_check, the station has no replay set or no runs in it yet (no-runs-to-replay), the plan changes nothing that changes how its runs go (nothing-to-replay), the line’s replay_check ceiling, which the change and its baseline share, cannot pay for the paired tasks the gain test needs (check-ceiling-too-low), the commit is not the newest push of its pull request and has no check that runs, passed or failed, so none starts (not-newest-push, which GitHub’s delay after a force push can cause: ask once more after about 30 seconds), or the plan also changes a secret, skill, harness profile, integration or hook the station depends on, which a replay cannot use before apply (dependency-changed); memory sets, and run.starting hooks whose steps call only read-only tools, are replayed as planned instead',
    CeilingTooLowProblemResponseDto,
  )
  @ApiProblemResponse(
    HttpStatus.FORBIDDEN,
    'A caller who may read the team but not plan',
  )
  async start(
    @Param('teamId') teamId: string,
    @IdempotencyKeyHeader() key: string,
    @Body() body: unknown,
    @Headers(KNOWN_PROBLEMS_HEADER.toLowerCase())
    knownProblems: string | undefined,
    @CurrentActor() actor: Actor,
    @Res({ passthrough: true }) response: Answerable,
  ): Promise<ReplayCheckResponseDto> {
    const started = await this.commandBus.execute<
      StartReplayCheckCommand,
      ReplayCheckStartedOutcome
    >(
      new StartReplayCheckCommand(
        teamId,
        {
          lineId: textAt(
            body,
            'lineId',
            'Line ID must name the line of the station.',
          ),
          stationKey: textAt(
            body,
            'stationKey',
            'Station key must be the key of the planned station.',
          ),
          station: fieldsOf(body).station,
          line: fieldsOf(body).line,
          changed: changedIn(body),
          reference: referenceIn(body),
        },
        repeatsIn(body),
        actor,
        key,
      ),
    );

    if (started.outcome === 'unchanged') {
      return nothingToReplay(started.scoringPinnedToLive);
    }

    if (started.outcome === 'dependency-changed') {
      return dependencyChanged(started.changed);
    }

    if (started.outcome === 'no-runs-to-replay') {
      return noRunsToReplay(started);
    }

    if (started.outcome === 'ceiling-too-low') {
      return ceilingTooLow(started);
    }

    if (started.outcome === 'not-newest-push') {
      return notNewestPush(started, knownProblems);
    }

    if (started.outcome === 'reused') {
      response.status(HttpStatus.OK);

      return this.toResponse(teamId, started.id, actor.principal, true);
    }

    return respondCreated(KIND, started, (id) =>
      this.toResponse(teamId, id, actor.principal),
    );
  }

  @Get('replay-checks/:checkId')
  @ApiOperation({
    operationId: 'readReplayCheck',
    summary:
      'Read a replay check and its result: running, passed, failed or undecided, with the tasks it regressed on and why',
  })
  @ApiParam({ name: 'checkId', type: String })
  @ApiOkResponse({ type: ReplayCheckResponseDto })
  read(
    @Param('teamId') teamId: string,
    @Param('checkId') checkId: string,
    @CurrentPrincipal() principal: Principal,
  ): Promise<ReplayCheckResponseDto> {
    return this.toResponse(teamId, checkId, principal);
  }

  @Post('replay-checks/:checkId/stop')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    operationId: 'stopReplayCheck',
    summary:
      'Stop a running replay check: its queued replay runs are dropped, its runs in flight are cancelled, and it ends undecided because it was stopped',
    description:
      'Also stops the baseline replay the check started for itself, unless another running check measures against it: then only the check’s own runs stop, and stopNote says so. Replays a check reuses from a search are not stopped; stop that search instead. A stopped check stays undecided, and is never a reason to keep a baseline running.',
  })
  @ApiParam({ name: 'checkId', type: String })
  @ApiOkResponse({
    type: ReplayCheckResponseDto,
    description: 'The check after the stop, as a read returns it',
  })
  @ApiProblemResponse(
    HttpStatus.CONFLICT,
    'The check has already ended or was stopped, waits only for judging, or runs only on a search’s replays',
  )
  @ApiProblemResponse(
    HttpStatus.FORBIDDEN,
    'A caller who may read the team but not plan',
  )
  async stop(
    @Param('teamId') teamId: string,
    @Param('checkId') checkId: string,
    @CurrentActor() actor: Actor,
  ): Promise<ReplayCheckResponseDto> {
    return respondUpdated(
      KIND,
      await this.commandBus.execute<StopReplayCheckCommand, ResourceUpdated>(
        new StopReplayCheckCommand(teamId, checkId, actor),
      ),
      (id) => this.toResponse(teamId, id, actor.principal),
    );
  }

  private async toResponse(
    teamId: string,
    checkId: string,
    principal: Principal,
    reused = false,
  ): Promise<ReplayCheckResponseDto> {
    return new ReplayCheckResponseDto(
      await this.queryBus.execute<ReadReplayCheckQuery, ReplayCheckDto>(
        new ReadReplayCheckQuery(teamId, checkId, principal),
      ),
      reused,
    );
  }
}
