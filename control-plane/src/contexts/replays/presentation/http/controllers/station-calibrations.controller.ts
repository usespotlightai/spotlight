import {
  Body,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Res,
} from '@nestjs/common';
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import {
  ApiNoContentResponse,
  ApiBody,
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
import { ProblemException } from '@platform/http/resources/problem.exception';
import { respondUpdated } from '@platform/http/resources/resource-responses';
import { ProposeCeilingRaiseCommand } from '@replays/application/commands/propose-ceiling-raise.command';
import { ProposeJudgeDraftCommand } from '@replays/application/commands/propose-judge-draft.command';
import { SendHeldJudgeProposalCommand } from '@replays/application/commands/send-held-judge-proposal.command';
import { StartStationCalibrationCommand } from '@replays/application/commands/start-station-calibration.command';
import { StopStationCalibrationCommand } from '@replays/application/commands/stop-station-calibration.command';
import type { CalibrationPlanDto } from '@replays/application/dto/calibration-plan.dto';
import type { CeilingRaiseProposed } from '@replays/application/dto/ceiling-raise-proposed.dto';
import type { JudgeDraftProposed } from '@replays/application/dto/judge-draft-proposed.dto';
import type {
  StationCalibrationDto,
  StationCalibrationStarted,
} from '@replays/application/dto/station-calibration.dto';
import type { StationSearchabilityDto } from '@replays/application/dto/station-searchability.dto';
import { ReadCalibrationPlanQuery } from '@replays/application/queries/read-calibration-plan.query';
import { ReadStationCalibrationQuery } from '@replays/application/queries/read-station-calibration.query';
import { ReadStationSearchabilityQuery } from '@replays/application/queries/read-station-searchability.query';
import {
  CALIBRATION_HAS_NO_RUNS,
  CALIBRATION_SEARCHING,
} from '@replays/application/rendering/station-change-refusals';
import {
  raisedCeilingIn,
  raiseToIn,
} from '@replays/presentation/http/controllers/requests';
import { CalibrationPlanResponseDto } from '@replays/presentation/http/dto/calibration-plan.response.dto';
import {
  CeilingRaiseProposedResponseDto,
  CeilingTooLowProblemResponseDto,
  ProposeCeilingRaiseRequestDto,
  problemRaiseOf,
} from '@replays/presentation/http/dto/ceiling-raise.response.dto';
import { JudgeDraftProposedResponseDto } from '@replays/presentation/http/dto/judge-draft-proposed.response.dto';
import { StationCalibrationResponseDto } from '@replays/presentation/http/dto/station-calibration.response.dto';
import { StationSearchabilityResponseDto } from '@replays/presentation/http/dto/station-searchability.response.dto';
import type { ResourceUpdated } from '@shared-kernel/application/dto/resource-outcomes.dto';
import type { Actor } from '@shared-kernel/domain/value-objects/actor.vo';
import type { Principal } from '@shared-kernel/domain/value-objects/principal.vo';

const KIND = 'replay calibration';

interface Answerable {
  status(code: number): unknown;
}

const REFUSALS = {
  'no-replay-check': [
    'Line has no replay_check',
    'A calibration replays under the ceiling of the line’s replay_check. Please add one to the line.',
  ],
  'no-runs-to-replay': [
    'Station has no runs to replay yet',
    CALIBRATION_HAS_NO_RUNS,
  ],
  searching: ['A search of the station is running', CALIBRATION_SEARCHING],
} as const;

const UNREADABLE = {
  'too-few-tasks':
    'Replay set has too few tasks, accepted without a correction, to calibrate',
  'too-few-sent-back':
    'Replay set has too few runs people sent back to calibrate',
  'ceiling-too-low': 'Replay_check ceiling cannot pay for a calibration',
  'over-month': 'Line search month cannot pay for judging a calibration',
  'awaiting-live-runs': 'The live config has too few live runs of its own',
  paused: 'The station’s paused calibration waits for its budget',
} as const;

@InAudience('automation')
@ConventionalApiController('teams/:teamId', 'replays')
@ApiParam({ name: 'teamId', type: String })
@ApiParam({ name: 'stationId', type: String })
@ApiProblemResponse(
  HttpStatus.NOT_FOUND,
  'No such team or station for this caller, or the station has no replay set or live config yet',
)
export class StationCalibrationsController {
  constructor(
    private readonly commandBus: CommandBus,
    private readonly queryBus: QueryBus,
  ) {}

  @Get('stations/:stationId/calibration')
  @ApiOperation({
    operationId: 'readStationCalibration',
    summary:
      'Read whether replays of a station’s live config track live acceptance, which searches rely on',
    description:
      'Every task of the replay set was accepted live. The reading compares how often replays of the live config succeed on them, and how often two repeats of a task disagree (the A/A), with the standard. It is kept per config and judge rubric, and measured again by each replay of the whole set that repeats every run.',
  })
  @ApiOkResponse({ type: StationCalibrationResponseDto })
  async read(
    @Param('teamId') teamId: string,
    @Param('stationId') stationId: string,
    @CurrentPrincipal() principal: Principal,
  ): Promise<StationCalibrationResponseDto> {
    return this.toResponse(teamId, stationId, principal);
  }

  @Get('stations/:stationId/searchability')
  @ApiOperation({
    operationId: 'readStationSearchability',
    summary:
      'Read whether Spotlight can search a station for a better config, and if not, why and what to do',
    description:
      'A search needs searches on, a judge on the station, a replay_check on the line, accepted runs to replay and, under a refusing standard, replays that track live. Each reason that holds is listed with what fixes it.',
  })
  @ApiOkResponse({ type: StationSearchabilityResponseDto })
  async searchability(
    @Param('teamId') teamId: string,
    @Param('stationId') stationId: string,
    @CurrentPrincipal() principal: Principal,
  ): Promise<StationSearchabilityResponseDto> {
    return new StationSearchabilityResponseDto(
      await this.queryBus.execute<
        ReadStationSearchabilityQuery,
        StationSearchabilityDto
      >(new ReadStationSearchabilityQuery(teamId, stationId, principal)),
    );
  }

  @Get('stations/:stationId/calibration/plan')
  @ApiOperation({
    operationId: 'readCalibrationPlan',
    summary:
      'Read what a calibration started now would replay and cost, and why it would be refused',
    description:
      'It replays every task of the replay set twice with the live config, under the ceiling of the line’s replay_check, which pays for judging them too.',
  })
  @ApiOkResponse({ type: CalibrationPlanResponseDto })
  @ApiProblemResponse(HttpStatus.CONFLICT, 'The line has no replay_check')
  async plan(
    @Param('teamId') teamId: string,
    @Param('stationId') stationId: string,
    @CurrentPrincipal() principal: Principal,
  ): Promise<CalibrationPlanResponseDto> {
    return new CalibrationPlanResponseDto(
      await this.queryBus.execute<ReadCalibrationPlanQuery, CalibrationPlanDto>(
        new ReadCalibrationPlanQuery(teamId, stationId, principal),
      ),
    );
  }

  @Post('stations/:stationId/ceiling-raises')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({
    operationId: 'proposeCeilingRaise',
    summary:
      'Propose raising a written ceiling a start was refused under: Spotlight opens a config pull request on the line’s repository, which the team approves by merging',
    description:
      'The search ceiling raise is the one the station’s searchability names, and the replay_check one the one its calibration plan names: what the refused start’s plan prices, rounded up to a whole amount. A refused replay check names its own raise in its problem’s `raise`; send its `to` amount to propose that one, or the plan’s when that one is higher. The search_month one raises the line’s monthly_ceiling, or writes a sized one, to what a calibration paused on the month lacks, as its plan names it.',
  })
  @ApiBody({ type: ProposeCeilingRaiseRequestDto })
  @ApiResponse({
    status: HttpStatus.ACCEPTED,
    description: 'The config pull request is opening',
    type: CeilingRaiseProposedResponseDto,
  })
  @ApiProblemResponse(
    HttpStatus.CONFLICT,
    'No start is refused under that written ceiling now (nothing-to-raise), the line has no source repository (no-source), or a config pull request is already open at the station',
  )
  @ApiProblemResponse(
    HttpStatus.FORBIDDEN,
    'A caller who may read the team but not plan',
  )
  async proposeRaise(
    @Param('teamId') teamId: string,
    @Param('stationId') stationId: string,
    @Body() body: unknown,
    @CurrentActor() actor: Actor,
  ): Promise<CeilingRaiseProposedResponseDto> {
    const proposed = await this.commandBus.execute<
      ProposeCeilingRaiseCommand,
      CeilingRaiseProposed
    >(
      new ProposeCeilingRaiseCommand(
        teamId,
        stationId,
        raisedCeilingIn(body),
        raiseToIn(body),
        actor,
      ),
    );

    switch (proposed.outcome) {
      case 'forbidden':
        throw ProblemException.forbidden(KIND, proposed.act);
      case 'nothing-to-raise':
        throw ProblemException.of({
          slug: 'nothing-to-raise',
          title: 'No start is refused under that ceiling',
          status: HttpStatus.CONFLICT,
          detail: 'The ceiling already pays for the start.',
        });
      case 'no-source':
        throw ProblemException.of({
          slug: 'no-source',
          title: 'Line has no source repository',
          status: HttpStatus.CONFLICT,
          detail:
            'Spotlight opens config pull requests on the line’s source repository. Please set the line’s source.',
        });
      case 'proposed':
        return new CeilingRaiseProposedResponseDto(
          proposed.pullRequestId,
          proposed.raise,
        );
    }
  }

  @Post('stations/:stationId/calibration')
  @ApiOperation({
    operationId: 'startStationCalibration',
    summary:
      'Measure the calibration again: replay the whole set with the live config, each run twice, under the ceiling of the line’s replay_check',
    description:
      'A search measures it with its own replay when a station has none for its config. Start one by hand after a fix to how replays run or are judged. A calibration that paused at its ceiling is resumed instead, keeping the runs it read.',
  })
  @ApiResponse({
    status: HttpStatus.CREATED,
    description:
      'The calibration replay started, or the paused one resumed; measuringReplayId names it',
    type: StationCalibrationResponseDto,
  })
  @ApiOkResponse({
    type: StationCalibrationResponseDto,
    description:
      'A replay that measures it is already running; nothing more started',
  })
  @ApiProblemResponse(
    HttpStatus.CONFLICT,
    'The line has no replay_check, the replay set has no runs or too few to calibrate (too-few-tasks, or too-few-sent-back where the judge needs runs people sent back), the replay_check ceiling cannot pay for replaying them twice and judging them (ceiling-too-low), what is left of the line’s search month cannot pay for judging a calibration under a ceiling Spotlight sized (over-month), the station’s paused calibration still waits for its budget (paused), the live config replaced another and has too few live runs of its own to price its replays, or a search of the station is running',
    CeilingTooLowProblemResponseDto,
  )
  @ApiProblemResponse(
    HttpStatus.FORBIDDEN,
    'A caller who may read the team but not plan',
  )
  async start(
    @Param('teamId') teamId: string,
    @Param('stationId') stationId: string,
    @CurrentActor() actor: Actor,
    @Res({ passthrough: true }) response: Answerable,
  ): Promise<StationCalibrationResponseDto> {
    const started = await this.commandBus.execute<
      StartStationCalibrationCommand,
      StationCalibrationStarted
    >(new StartStationCalibrationCommand(teamId, stationId, actor));

    switch (started.outcome) {
      case 'forbidden':
        throw ProblemException.forbidden(KIND, started.act);
      case 'started':
      case 'resumed':
        response.status(HttpStatus.CREATED);
        break;
      case 'measuring':
        response.status(HttpStatus.OK);
        break;
      case 'no-replay-check':
      case 'no-runs-to-replay':
      case 'searching': {
        const [title, detail] = REFUSALS[started.outcome];

        throw ProblemException.of({
          slug: started.outcome,
          title,
          status: HttpStatus.CONFLICT,
          detail,
        });
      }
      case 'too-few-tasks':
      case 'too-few-sent-back':
      case 'ceiling-too-low':
      case 'over-month':
      case 'awaiting-live-runs':
      case 'paused':
        throw ProblemException.of({
          slug: started.outcome,
          title: UNREADABLE[started.outcome],
          status: HttpStatus.CONFLICT,
          detail: started.detail,
          ...problemRaiseOf(started.raise),
        });
    }

    return this.toResponse(teamId, stationId, actor.principal);
  }

  @Post('stations/:stationId/calibrations/:replayId/stop')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    operationId: 'stopStationCalibration',
    summary:
      'Stop a running calibration of the station, whether a person started it or Spotlight grew it: its queued replay runs are dropped and its runs in flight are cancelled',
    description:
      'A calibration a search runs as its seed stops only with its search.',
  })
  @ApiParam({ name: 'replayId', type: String })
  @ApiNoContentResponse({
    description:
      'The calibration stopped; what it replayed before the stop still reads',
  })
  @ApiProblemResponse(HttpStatus.CONFLICT, 'The calibration has already ended')
  @ApiProblemResponse(
    HttpStatus.FORBIDDEN,
    'A caller who may read the team but not plan',
  )
  async stop(
    @Param('teamId') teamId: string,
    @Param('stationId') stationId: string,
    @Param('replayId') replayId: string,
    @CurrentActor() actor: Actor,
  ): Promise<void> {
    await respondUpdated(
      KIND,
      await this.commandBus.execute<
        StopStationCalibrationCommand,
        ResourceUpdated
      >(new StopStationCalibrationCommand(teamId, stationId, replayId, actor)),
      async () => undefined,
    );
  }

  @Post('stations/:stationId/held-judge-proposal/pull-request')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    operationId: 'sendHeldJudgeProposal',
    summary:
      'Open the config pull request of the judge proposal Spotlight held, as it loosens the judge and read no work people sent back',
    description:
      'Spotlight releases such a proposal itself once a calibration reads work people sent back; this sends it before then, in the caller’s name.',
  })
  @ApiNoContentResponse({
    description:
      'The proposal is sent; its config pull request opens like any other judge proposal’s',
  })
  @ApiProblemResponse(
    HttpStatus.CONFLICT,
    'The station has no held judge proposal, its live config changed since that one was proved, or it has an open config pull request',
  )
  @ApiProblemResponse(
    HttpStatus.FORBIDDEN,
    'A caller who may read the team but not plan',
  )
  async sendHeldJudgeProposal(
    @Param('teamId') teamId: string,
    @Param('stationId') stationId: string,
    @CurrentActor() actor: Actor,
  ): Promise<void> {
    await respondUpdated(
      'judge proposal',
      await this.commandBus.execute<
        SendHeldJudgeProposalCommand,
        ResourceUpdated
      >(new SendHeldJudgeProposalCommand(teamId, stationId, actor)),
      async () => undefined,
    );
  }

  @Post('stations/:stationId/judge-draft/pull-request')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiOperation({
    operationId: 'proposeJudgeDraft',
    summary:
      'Propose the judge claims Spotlight drafted while replays do not track live runs: Spotlight opens a config pull request on the line’s repository, in the caller’s name',
    description:
      'The draft is the one the station’s searchability names on its replay-off-live reason, as `draft`. Spotlight does not replay it first. A second call finds the pull request the first opened, unless that one failed to open.',
  })
  @ApiResponse({
    status: HttpStatus.ACCEPTED,
    description: 'The config pull request is opening',
    type: JudgeDraftProposedResponseDto,
  })
  @ApiProblemResponse(
    HttpStatus.CONFLICT,
    'The station has no drafted claim, the line has no source repository (no-source), or another config pull request is open at the station (pull-request-open)',
  )
  @ApiProblemResponse(
    HttpStatus.FORBIDDEN,
    'A caller who may read the team but not plan',
  )
  async proposeJudgeDraft(
    @Param('teamId') teamId: string,
    @Param('stationId') stationId: string,
    @CurrentActor() actor: Actor,
  ): Promise<JudgeDraftProposedResponseDto> {
    const proposed = await this.commandBus.execute<
      ProposeJudgeDraftCommand,
      JudgeDraftProposed
    >(new ProposeJudgeDraftCommand(teamId, stationId, actor));

    switch (proposed.outcome) {
      case 'forbidden':
        throw ProblemException.forbidden(KIND, proposed.act);
      case 'no-source':
        throw ProblemException.of({
          slug: 'no-source',
          title: 'Line has no source repository',
          status: HttpStatus.CONFLICT,
          detail:
            'Spotlight opens config pull requests on the line’s source repository. Please set the line’s source.',
        });
      case 'pull-request-open':
        throw ProblemException.of({
          slug: 'pull-request-open',
          title: 'Another config pull request is open at this station',
          status: HttpStatus.CONFLICT,
          detail: 'Merge or close the open config pull request first.',
        });
      case 'proposed':
        return new JudgeDraftProposedResponseDto(proposed.pullRequestId);
    }
  }

  private async toResponse(
    teamId: string,
    stationId: string,
    principal: Principal,
  ): Promise<StationCalibrationResponseDto> {
    return new StationCalibrationResponseDto(
      await this.queryBus.execute<
        ReadStationCalibrationQuery,
        StationCalibrationDto
      >(new ReadStationCalibrationQuery(teamId, stationId, principal)),
    );
  }
}
