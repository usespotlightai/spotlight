import type {
  CutMemoryDto,
  ForgottenMemoryDto,
  InsightsMemoryDto,
} from '@insights/application/dto/insights-memory.dto';
import { InsightsPeriodResponseDto } from '@insights/presentation/http/dto/insights-common.response.dto';
import { MeasureVerdictResponseDto } from '@insights/presentation/http/dto/measure-verdict.response.dto';
import { RunTallyResponseDto } from '@insights/presentation/http/dto/station-insights.response.dto';
import { ApiProperty } from '@nestjs/swagger';

export class ForgottenMemoryResponseDto {
  @ApiProperty({ example: 'revision_1' })
  readonly revisionId: string;

  @ApiProperty({ example: 'delivery/implementation/uploads-retry' })
  readonly key: string;

  @ApiProperty({ example: 'Run the migrations before the tests.' })
  readonly body: string;

  @ApiProperty({
    example: 'Runs with it end no better than runs without it',
    description: 'Why the team forgot it',
  })
  readonly reason: string;

  @ApiProperty({
    example: '2026-09-30T10:00:00.000Z',
    description: 'When the pull request that deleted its file merged',
  })
  readonly at: string;

  constructor(forgotten: ForgottenMemoryDto) {
    this.revisionId = forgotten.revisionId;
    this.key = forgotten.key;
    this.body = forgotten.body;
    this.reason = forgotten.reason;
    this.at = forgotten.at;
  }
}

export class CutMemoryResponseDto {
  @ApiProperty({ example: 'revision_1' })
  readonly revisionId: string;

  @ApiProperty({ example: 'delivery/implementation/uploads-retry' })
  readonly key: string;

  @ApiProperty({ example: 'Run the migrations before the tests.' })
  readonly body: string;

  @ApiProperty({
    example: 3,
    description: 'Runs that the cap cut it from and that then read it',
  })
  readonly runs: number;

  constructor(cut: CutMemoryDto) {
    this.revisionId = cut.revisionId;
    this.key = cut.key;
    this.body = cut.body;
    this.runs = cut.runs;
  }
}

export class InsightsMemoryResponseDto {
  @ApiProperty({ type: InsightsPeriodResponseDto })
  readonly period: InsightsPeriodResponseDto;

  @ApiProperty({
    example: 14,
    description: 'Memory files that stand for the team now',
  })
  readonly standingCount: number;

  @ApiProperty({
    example: 9,
    description: 'Memories briefed to at least one run in the period',
  })
  readonly memoriesBriefed: number;

  @ApiProperty({
    example: 4,
    description: 'Memories a run read from the memory folder in the period',
  })
  readonly memoriesRead: number;

  @ApiProperty({
    example: 2,
    description: 'Memories a run looked up with spotlight recall in the period',
  })
  readonly memoriesRecalled: number;

  @ApiProperty({
    example: 3,
    description:
      'Memories given to a run when it touched a path they are about, in the period',
  })
  readonly memoriesDelivered: number;

  @ApiProperty({
    example: 1,
    description:
      'Memories the cap cut from a run that the run then read, recalled or was given',
  })
  readonly memoriesCutThenRead: number;

  @ApiProperty({ example: 30, description: 'Runs briefed any memory' })
  readonly runsBriefed: number;

  @ApiProperty({
    example: 8,
    description: 'Runs that read any memory from the folder',
  })
  readonly runsRead: number;

  @ApiProperty({
    example: 3,
    description: 'Runs that looked up any memory with spotlight recall',
  })
  readonly runsRecalled: number;

  @ApiProperty({
    example: 5,
    description: 'Runs given any memory when they touched its path',
  })
  readonly runsDelivered: number;

  @ApiProperty({
    example: 2,
    description:
      'Runs that read, recalled or were given a memory the cap cut from their briefing',
  })
  readonly runsCutThenRead: number;

  @ApiProperty({
    type: CutMemoryResponseDto,
    isArray: true,
    description:
      'The five memories the cap cut most often from runs that then read them, the most runs first',
  })
  readonly cutThenRead: readonly CutMemoryResponseDto[];

  @ApiProperty({
    type: ForgottenMemoryResponseDto,
    isArray: true,
    description:
      'Memories the team forgot in the period, by a merged pull request that deleted their file, the latest first',
  })
  readonly forgotten: readonly ForgottenMemoryResponseDto[];

  @ApiProperty({
    type: RunTallyResponseDto,
    description: 'How runs that were briefed or read a memory turned out',
  })
  readonly withMemories: RunTallyResponseDto;

  @ApiProperty({
    type: RunTallyResponseDto,
    description: 'How the rest of the runs turned out',
  })
  readonly withoutMemories: RunTallyResponseDto;

  @ApiProperty({
    type: MeasureVerdictResponseDto,
    isArray: true,
    description:
      'Each measure over the runs without memories against the runs with them, and whether runs with memories did better',
  })
  readonly verdicts: readonly MeasureVerdictResponseDto[];

  constructor(memory: InsightsMemoryDto) {
    this.period = new InsightsPeriodResponseDto(memory.period);
    this.standingCount = memory.standingCount;
    this.memoriesBriefed = memory.memoriesBriefed;
    this.memoriesRead = memory.memoriesRead;
    this.memoriesRecalled = memory.memoriesRecalled;
    this.memoriesDelivered = memory.memoriesDelivered;
    this.memoriesCutThenRead = memory.memoriesCutThenRead;
    this.runsBriefed = memory.runsBriefed;
    this.runsRead = memory.runsRead;
    this.runsRecalled = memory.runsRecalled;
    this.runsDelivered = memory.runsDelivered;
    this.runsCutThenRead = memory.runsCutThenRead;
    this.cutThenRead = memory.cutThenRead.map(
      (each) => new CutMemoryResponseDto(each),
    );
    this.forgotten = memory.forgotten.map(
      (each) => new ForgottenMemoryResponseDto(each),
    );
    this.withMemories = new RunTallyResponseDto(memory.withMemories);
    this.withoutMemories = new RunTallyResponseDto(memory.withoutMemories);
    this.verdicts = memory.verdicts.map(
      (each) => new MeasureVerdictResponseDto(each),
    );
  }
}
