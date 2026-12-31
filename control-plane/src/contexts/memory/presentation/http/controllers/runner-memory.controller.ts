import { ForgetCommand } from '@memory/application/commands/forget.command';
import {
  LearnCommand,
  type MemoryLesson,
} from '@memory/application/commands/learn.command';
import { RecordDeliveryCommand } from '@memory/application/commands/record-delivery.command';
import { RecordRecallCommand } from '@memory/application/commands/record-recall.command';
import { RememberCommand } from '@memory/application/commands/remember.command';
import type { ProposedMemoryDto } from '@memory/application/dto/memory-review.dto';
import type { MemoryDto } from '@memory/application/dto/memory.dto';
import { ReadProposedMemoryQuery } from '@memory/application/queries/read-proposed-memory.query';
import { RecallMemoriesQuery } from '@memory/application/queries/recall-memories.query';
import { RecallMemoryQuery } from '@memory/application/queries/recall-memory.query';
import { ProposedMemoryResponseDto } from '@memory/presentation/http/dto/memory-review.response.dto';
import { MemoryResponseDto } from '@memory/presentation/http/dto/memory.response.dto';
import {
  DeliveredMemoriesRequestDto,
  ForgetRequestDto,
  ReadMemoryRequestDto,
  RecallMemoriesRequestDto,
  RememberRequestDto,
} from '@memory/presentation/http/dto/runner-memory.request.dto';
import {
  Body,
  Controller,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  UnprocessableEntityException,
} from '@nestjs/common';
import { CommandBus, QueryBus } from '@nestjs/cqrs';
import {
  ApiBody,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
  ApiUnauthorizedResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { CurrentMachine } from '@platform/http/decorators/current-machine.decorator';
import { MachineOnly } from '@platform/http/decorators/machine-only.decorator';

const text = (value: unknown): string =>
  typeof value === 'string' ? value : '';

const texts = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.filter((each): each is string => typeof each === 'string')
    : [];

const optional = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() ? value : null;

@ApiTags('runners')
@ApiUnauthorizedResponse({
  description: 'Missing, no longer valid or wrong runner token',
})
@ApiParam({ name: 'runId', type: String })
@ApiNotFoundResponse({ description: 'No such run leased by this runner' })
@MachineOnly()
@Controller('runs/:runId/memories')
export class RunnerMemoryController {
  constructor(
    private readonly commandBus: CommandBus,
    private readonly queryBus: QueryBus,
  ) {}

  @Post('recall')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    operationId: 'recallMemories',
    summary:
      'Search what the run’s team remembers, for an agent that needs more than its briefing. It records what the run recalled',
  })
  @ApiBody({ type: RecallMemoriesRequestDto })
  @ApiOkResponse({ type: MemoryResponseDto, isArray: true })
  @ApiUnprocessableEntityResponse({ description: 'Nothing to look for' })
  @ApiConflictResponse({
    description:
      'The run is a search, which recalls nothing the team remembers',
  })
  @ApiBody({ type: RecallMemoriesRequestDto })
  async recall(
    @Param('runId') runId: string,
    @Body() body: RecallMemoriesRequestDto | undefined,
    @CurrentMachine() runnerId: string,
  ): Promise<MemoryResponseDto[]> {
    const recalled = await this.queryBus.execute<
      RecallMemoriesQuery,
      MemoryDto[]
    >(new RecallMemoriesQuery(runId, runnerId, text(body?.words)));
    await this.commandBus.execute<RecordRecallCommand, void>(
      new RecordRecallCommand(
        runId,
        runnerId,
        recalled.map((each) => each.revisionId),
      ),
    );

    return recalled.map((each) => new MemoryResponseDto(each));
  }

  @Post('delivered')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    operationId: 'recordDeliveredMemories',
    summary:
      'Record the memories the run showed its agent because the agent used a path they are about',
  })
  @ApiBody({ type: DeliveredMemoriesRequestDto })
  @ApiNoContentResponse({ description: 'Recorded' })
  @ApiUnprocessableEntityResponse({
    description: 'Not a key like delivery/upload-retries',
  })
  @ApiConflictResponse({
    description:
      'The run is a search, which is shown nothing the team remembers',
  })
  @ApiBody({ type: DeliveredMemoriesRequestDto })
  async delivered(
    @Param('runId') runId: string,
    @Body() body: DeliveredMemoriesRequestDto | undefined,
    @CurrentMachine() runnerId: string,
  ): Promise<void> {
    await this.commandBus.execute<RecordDeliveryCommand, void>(
      new RecordDeliveryCommand(
        runId,
        runnerId,
        Array.isArray(body?.keys)
          ? body.keys.filter((each): each is string => typeof each === 'string')
          : [],
      ),
    );
  }

  @Post('read')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    operationId: 'recallMemory',
    summary:
      'Read one of the team’s memories in full, by its key. It records that the run recalled it',
  })
  @ApiBody({ type: ReadMemoryRequestDto })
  @ApiOkResponse({ type: MemoryResponseDto })
  @ApiUnprocessableEntityResponse({
    description: 'Not a key like delivery/upload-retries',
  })
  @ApiConflictResponse({
    description:
      'The run is a search, which recalls nothing the team remembers',
  })
  async recallOne(
    @Param('runId') runId: string,
    @Body() body: ReadMemoryRequestDto | undefined,
    @CurrentMachine() runnerId: string,
  ): Promise<MemoryResponseDto> {
    const recalled = await this.queryBus.execute<RecallMemoryQuery, MemoryDto>(
      new RecallMemoryQuery(runId, runnerId, text(body?.key)),
    );
    await this.commandBus.execute<RecordRecallCommand, void>(
      new RecordRecallCommand(runId, runnerId, [recalled.revisionId]),
    );

    return new MemoryResponseDto(recalled);
  }

  @Post()
  @ApiOperation({
    operationId: 'remember',
    summary:
      'Propose a memory from inside the run that cites the step that proposed it, or a person’s answer on a task',
    description:
      'Spotlight writes it into the folder of the team’s memory set in a pull request, and the inbox shows it beside the task.',
  })
  @ApiBody({ type: RememberRequestDto })
  @ApiCreatedResponse({ type: ProposedMemoryResponseDto })
  @ApiConflictResponse({
    description:
      'The run is isolated from the team or set at a past time, and remembers nothing for the team. With an answer: a memory was already proposed from it, or the team remembers something alike that the request does not name',
  })
  @ApiUnprocessableEntityResponse({
    description:
      'An unknown scope, a path outside the run’s repositories, a chat run without an answer, or an answer that teaches the agent nothing',
  })
  @ApiBody({ type: RememberRequestDto })
  async remember(
    @Param('runId') runId: string,
    @Body() body: RememberRequestDto | undefined,
    @CurrentMachine() runnerId: string,
  ): Promise<ProposedMemoryResponseDto> {
    const remembering = {
      body: text(body?.body),
      scope: optional(body?.scope),
      paths: texts(body?.paths),
    };
    const answer = optional(body?.answer);
    const replaces = optional(body?.replaces);
    const beside = texts(body?.beside);

    if (answer === null && (replaces !== null || beside.length > 0)) {
      throw new UnprocessableEntityException(
        'Name the memories that this one replaces or stands beside only with the person’s answer that it rests on.',
      );
    }

    const memoryId =
      answer === null
        ? await this.commandBus.execute<RememberCommand, string>(
            new RememberCommand(runId, runnerId, remembering),
          )
        : await this.learned(runId, runnerId, answer, {
            kind: 'remember',
            ...remembering,
            replaces,
            beside,
          });

    return this.proposed(runId, runnerId, memoryId);
  }

  @Post('forget')
  @ApiOperation({
    operationId: 'forget',
    summary:
      'Propose from inside the run that a memory is wrong and should be forgotten, citing the step that proposed it or a person’s answer on a task',
    description:
      'Spotlight deletes its file from the folder of its memory set in a pull request, with the reason given.',
  })
  @ApiBody({ type: ForgetRequestDto })
  @ApiCreatedResponse({ type: ProposedMemoryResponseDto })
  @ApiConflictResponse({
    description:
      'The run is isolated from the team or set at a past time, and changes nothing the team remembers',
  })
  @ApiUnprocessableEntityResponse({
    description:
      'Not a key like delivery/upload-retries, a memory that does not stand in the run’s team, no reason, a chat run without an answer, or an answer that teaches the agent nothing',
  })
  @ApiBody({ type: ForgetRequestDto })
  async forget(
    @Param('runId') runId: string,
    @Body() body: ForgetRequestDto | undefined,
    @CurrentMachine() runnerId: string,
  ): Promise<ProposedMemoryResponseDto> {
    const key = text(body?.key);
    const because = text(body?.because);
    const answer = optional(body?.answer);
    const memoryId =
      answer === null
        ? await this.commandBus.execute<ForgetCommand, string>(
            new ForgetCommand(runId, runnerId, key, because),
          )
        : await this.learned(runId, runnerId, answer, {
            kind: 'forget',
            key,
            because,
          });

    return this.proposed(runId, runnerId, memoryId);
  }

  private learned(
    runId: string,
    runnerId: string,
    answer: string,
    lesson: MemoryLesson,
  ): Promise<string> {
    return this.commandBus.execute<LearnCommand, string>(
      new LearnCommand(runId, runnerId, answer, lesson),
    );
  }

  private async proposed(
    runId: string,
    runnerId: string,
    memoryId: string,
  ): Promise<ProposedMemoryResponseDto> {
    return new ProposedMemoryResponseDto(
      await this.queryBus.execute<ReadProposedMemoryQuery, ProposedMemoryDto>(
        new ReadProposedMemoryQuery(runId, runnerId, memoryId),
      ),
    );
  }
}
