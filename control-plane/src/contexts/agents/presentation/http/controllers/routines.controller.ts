import { CancelRoutineCommand } from '@agents/application/commands/cancel-routine.command';
import { ChangeRoutineCommand } from '@agents/application/commands/change-routine.command';
import { PlanRoutineCommand } from '@agents/application/commands/plan-routine.command';
import { ResumeRoutineCommand } from '@agents/application/commands/resume-routine.command';
import type { RoutineView } from '@agents/application/ports/routines.port';
import { ListRoutinesQuery } from '@agents/application/queries/list-routines.query';
import {
  ChangeRoutineRequestDto,
  PlanRoutineRequestDto,
} from '@agents/presentation/http/dto/routine.request.dto';
import { PlannedRoutineResponseDto } from '@agents/presentation/http/dto/routine.response.dto';
import {
  plannedRoutineInput,
  routineChangesInput,
} from '@agents/presentation/http/mappers/routine-input';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  NotFoundException,
  Param,
  Patch,
  Post,
} from '@nestjs/common';
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
  ApiUnauthorizedResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import type { AuthenticatedUser } from '@platform/http/authenticated-user';
import { CurrentUser } from '@platform/http/decorators/current-user.decorator';

const ROUTINE = ApiParam({
  name: 'routineId',
  example: '3f8a1c6e-5d27-4b9a-8e40-7c1d2f6b9a35',
});

const REFUSED = ApiForbiddenResponse({
  description:
    'The caller does not act on the team, or Terraform manages the routine',
});

const IMPOSSIBLE = ApiUnprocessableEntityResponse({
  description:
    'A title, instruction, time, schedule or time zone that a routine cannot have',
});

@ApiTags('agents')
@ApiUnauthorizedResponse({ description: 'No valid session' })
@ApiNotFoundResponse({
  description: 'No such agent or routine for this caller',
})
@ApiParam({ name: 'agentId', example: '3f8a1c6e-5d27-4b9a-8e40-7c1d2f6b9a35' })
@Controller('agents/:agentId/routines')
export class RoutinesController {
  constructor(
    private readonly commandBus: CommandBus,
    private readonly queryBus: QueryBus,
  ) {}

  @Get()
  @ApiOperation({
    operationId: 'listRoutines',
    summary: 'List the routines and follow-ups of an agent, oldest first',
    description:
      'Those from private chats show only to the person of that chat.',
  })
  @ApiOkResponse({ type: PlannedRoutineResponseDto, isArray: true })
  async list(
    @Param('agentId') agentId: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<PlannedRoutineResponseDto[]> {
    const listed = await this.queryBus.execute<
      ListRoutinesQuery,
      readonly RoutineView[] | null
    >(new ListRoutinesQuery(agentId, user.id));

    if (!listed) {
      throw new NotFoundException();
    }

    return listed.map((each) => new PlannedRoutineResponseDto(each));
  }

  @Post()
  @ApiOperation({
    operationId: 'planRoutine',
    summary: 'Plan a routine or a follow-up in the team chat of an agent',
  })
  @ApiBody({ type: PlanRoutineRequestDto })
  @ApiCreatedResponse({ type: PlannedRoutineResponseDto })
  @ApiBadRequestResponse({
    description: 'A field of the wrong type, or not exactly one of at and cron',
  })
  @REFUSED
  @ApiConflictResponse({ description: 'The agent has 50 routines already' })
  @IMPOSSIBLE
  async plan(
    @Param('agentId') agentId: string,
    @Body() body: unknown,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<PlannedRoutineResponseDto> {
    const { title, instruction, schedule, timezone } =
      plannedRoutineInput(body);

    return this.shown(
      new PlanRoutineCommand(
        agentId,
        user.id,
        title,
        instruction,
        schedule,
        timezone,
      ),
    );
  }

  @Patch(':routineId')
  @ApiOperation({
    operationId: 'changeRoutine',
    summary: 'Change a routine; what is left out stays as it is',
  })
  @ROUTINE
  @ApiBody({ type: ChangeRoutineRequestDto })
  @ApiOkResponse({ type: PlannedRoutineResponseDto })
  @ApiBadRequestResponse({
    description: 'A field of the wrong type, or both at and cron',
  })
  @REFUSED
  @ApiConflictResponse({
    description: 'Somebody else changed it at the same time',
  })
  @IMPOSSIBLE
  change(
    @Param('agentId') agentId: string,
    @Param('routineId') routineId: string,
    @Body() body: unknown,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<PlannedRoutineResponseDto> {
    return this.shown(
      new ChangeRoutineCommand(
        agentId,
        user.id,
        routineId,
        routineChangesInput(body),
      ),
    );
  }

  @Delete(':routineId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ operationId: 'cancelRoutine', summary: 'Cancel a routine' })
  @ROUTINE
  @ApiNoContentResponse({ description: 'The routine is gone' })
  @REFUSED
  async cancel(
    @Param('agentId') agentId: string,
    @Param('routineId') routineId: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<void> {
    await this.done(new CancelRoutineCommand(agentId, user.id, routineId));
  }

  @Post(':routineId/resume')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    operationId: 'resumeRoutine',
    summary: 'Resume a routine that paused itself after three failed turns',
  })
  @ROUTINE
  @ApiNoContentResponse({ description: 'The routine is active' })
  @ApiForbiddenResponse({ description: 'The caller does not act on the team' })
  async resume(
    @Param('agentId') agentId: string,
    @Param('routineId') routineId: string,
    @CurrentUser() user: AuthenticatedUser,
  ): Promise<void> {
    await this.done(new ResumeRoutineCommand(agentId, user.id, routineId));
  }

  private async shown(
    command: PlanRoutineCommand | ChangeRoutineCommand,
  ): Promise<PlannedRoutineResponseDto> {
    const routine = await this.commandBus.execute<
      typeof command,
      RoutineView | null
    >(command);

    if (!routine) {
      throw new NotFoundException();
    }

    return new PlannedRoutineResponseDto(routine);
  }

  private async done(
    command: CancelRoutineCommand | ResumeRoutineCommand,
  ): Promise<void> {
    if (!(await this.commandBus.execute<typeof command, boolean>(command))) {
      throw new NotFoundException();
    }
  }
}
