import { ApiExtraModels, ApiProperty, getSchemaPath } from '@nestjs/swagger';
import {
  TRACE_CONNECTION_ERRORS,
  TRACE_CONNECTION_OUTCOMES,
  TRACE_CONNECTION_REASONS,
  type TraceConnectionDto,
  type TraceSpendDto,
} from '@work/application/dto/task-trace.dto';
import {
  JournalStepResponseDto,
  RunSpanResponseDto,
} from '@work/presentation/http/dto/run-journal.response.dto';

const KINDS = ['run', 'phase', 'step', 'span', 'connection'];
const TONES = ['agent', 'overhead', 'failed'];

export class TraceConnectionResponseDto {
  @ApiProperty({ example: 'paste.example.net' })
  readonly host: string;

  @ApiProperty({ example: 443 })
  readonly port: number;

  @ApiProperty({
    enum: TRACE_CONNECTION_OUTCOMES,
    description:
      'blocked: egress stopped it. failed: egress could not open it. injected: egress injected a secret into the request',
  })
  readonly outcome: string;

  @ApiProperty({
    type: Number,
    nullable: true,
    example: 401,
    description: 'The status the host answered an injected request with',
  })
  readonly status: number | null;

  @ApiProperty({
    enum: [...TRACE_CONNECTION_REASONS, null],
    nullable: true,
    description: 'Why egress blocked the connection or could not open it',
  })
  readonly reason: string | null;

  @ApiProperty({
    enum: [...TRACE_CONNECTION_ERRORS, null],
    nullable: true,
    description:
      'The error of the connection. blocked: egress stopped it. failed: egress could not open it. auth-failed: the host answered an injected request with 401 or 403. server-error: the host answered it with 500 or more. null: no error',
  })
  readonly error: string | null;

  @ApiProperty({
    example: 3,
    description:
      'How many times the same error occurred in this row. The row starts at the first time',
  })
  readonly count: number;

  constructor(connection: TraceConnectionDto) {
    this.host = connection.host;
    this.port = connection.port;
    this.outcome = connection.outcome;
    this.status = connection.status;
    this.reason = connection.reason;
    this.error = connection.error;
    this.count = connection.count;
  }
}

export class MeasuredTraceSpendResponseDto {
  @ApiProperty({
    enum: [true],
    description: 'Spotlight read what the run used',
  })
  readonly known = true as const;

  @ApiProperty({
    nullable: true,
    type: Number,
    example: 4.97,
    description:
      'What the run cost: its agent harness and the models its tools called, in one currency',
  })
  readonly totalCost: number | null;

  @ApiProperty({
    nullable: true,
    type: Number,
    example: 0.12,
    description:
      'The part of totalCost that tools reported for the models they called; null where no tool did',
  })
  readonly meteredCost: number | null;

  @ApiProperty({ nullable: true, type: String, example: 'USD' })
  readonly currency: string | null;

  constructor(spend: Extract<TraceSpendDto, { known: true }>) {
    this.totalCost = spend.totalCost;
    this.meteredCost = spend.meteredCost;
    this.currency = spend.currency;
  }
}

export class UnknownTraceSpendResponseDto {
  @ApiProperty({
    enum: [false],
    description:
      'Spotlight could not read what the run used, so its cost is unknown',
  })
  readonly known = false as const;
}

const traceSpendToResponse = (
  spend: TraceSpendDto,
): MeasuredTraceSpendResponseDto | UnknownTraceSpendResponseDto =>
  spend.known
    ? new MeasuredTraceSpendResponseDto(spend)
    : new UnknownTraceSpendResponseDto();

@ApiExtraModels(MeasuredTraceSpendResponseDto, UnknownTraceSpendResponseDto)
export class TraceNodeResponseDto {
  @ApiProperty({ example: 'run:run_1' })
  readonly id: string;

  @ApiProperty({ enum: KINDS, example: 'run' })
  readonly kind: string;

  @ApiProperty({ example: 'Implementation' })
  readonly name: string;

  @ApiProperty({ example: '2026-09-01T13:25:04.000Z' })
  readonly startedAt: string;

  @ApiProperty({ example: 143_000, description: 'How long it took, in ms' })
  readonly ms: number;

  @ApiProperty({
    enum: TONES,
    example: 'agent',
    description: 'The agent working, the overhead around it, or an error',
  })
  readonly category: string;

  @ApiProperty({
    nullable: true,
    oneOf: [
      { $ref: getSchemaPath(MeasuredTraceSpendResponseDto) },
      { $ref: getSchemaPath(UnknownTraceSpendResponseDto) },
    ],
    description:
      'On a run row: what the run cost, or that Spotlight could not read it. Null on every other row',
  })
  readonly spend:
    | MeasuredTraceSpendResponseDto
    | UnknownTraceSpendResponseDto
    | null;

  @ApiProperty({ nullable: true, type: () => JournalStepResponseDto })
  readonly step: JournalStepResponseDto | null;

  @ApiProperty({
    nullable: true,
    type: Number,
    example: 11,
    description:
      'On a row of a journal step: the number of the step in the run’s journal, (attempt − 1) × 1,000,000 + its position in that attempt’s journal, from 0. A citation of a step names this place',
  })
  readonly place: number | null;

  @ApiProperty({ nullable: true, type: () => RunSpanResponseDto })
  readonly span: RunSpanResponseDto | null;

  @ApiProperty({
    nullable: true,
    type: () => TraceConnectionResponseDto,
    description:
      'On a connection row: a connection of the run with an error, as a shared egress recorded it',
  })
  readonly connection: TraceConnectionResponseDto | null;

  @ApiProperty({
    enum: ['enforced', 'not-enforced', null],
    nullable: true,
    description:
      'On a run row: what the runner in the sandbox reported before the harness started. enforced: a direct connection around egress failed. not-enforced: it operated. null: the runner did not check',
  })
  readonly egressEnforcement: 'enforced' | 'not-enforced' | null;

  @ApiProperty({ type: () => [TraceNodeResponseDto] })
  readonly children: TraceNodeResponseDto[];

  constructor(
    id: string,
    kind: string,
    name: string,
    startedAt: string,
    ms: number,
    category: string,
    spend: TraceSpendDto | null,
    step: JournalStepResponseDto | null,
    place: number | null,
    span: RunSpanResponseDto | null,
    connection: TraceConnectionResponseDto | null,
    egressEnforcement: 'enforced' | 'not-enforced' | null,
    children: TraceNodeResponseDto[],
  ) {
    this.id = id;
    this.kind = kind;
    this.name = name;
    this.startedAt = startedAt;
    this.ms = ms;
    this.category = category;
    this.spend = spend && traceSpendToResponse(spend);
    this.step = step;
    this.place = place;
    this.span = span;
    this.connection = connection;
    this.egressEnforcement = egressEnforcement;
    this.children = children;
  }
}

export class TaskTraceResponseDto {
  @ApiProperty({ nullable: true, type: String })
  readonly startedAt: string | null;

  @ApiProperty({ example: 2_423_000, description: 'First run to last, in ms' })
  readonly ms: number;

  @ApiProperty({ example: 454, description: 'How many rows it draws' })
  readonly rows: number;

  @ApiProperty({ example: 21 })
  readonly errors: number;

  @ApiProperty({ type: () => [TraceNodeResponseDto] })
  readonly roots: TraceNodeResponseDto[];

  constructor(
    startedAt: string | null,
    ms: number,
    rows: number,
    errors: number,
    roots: TraceNodeResponseDto[],
  ) {
    this.startedAt = startedAt;
    this.ms = ms;
    this.rows = rows;
    this.errors = errors;
    this.roots = roots;
  }
}
