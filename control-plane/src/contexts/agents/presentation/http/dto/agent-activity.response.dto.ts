import type {
  WakeUpCauseView,
  WakeUpPlaceView,
} from '@agents/application/contracts/wake-up.contract';
import type {
  AgentSpendingDto,
  WakeUpDto,
} from '@agents/application/dto/agent-activity.dto';
import { WAKE_UP_CAUSES } from '@agents/domain/value-objects/wake-up-cause.vo';
import { WAKE_UP_PLACES } from '@agents/domain/value-objects/wake-up-place.vo';
import {
  WAKE_UP_RESULTS,
  WAKE_UP_STATES,
} from '@agents/domain/value-objects/wake-up-state';
import { ApiProperty } from '@nestjs/swagger';

export class WakeUpPlaceResponseDto {
  @ApiProperty({
    enum: WAKE_UP_PLACES,
    example: 'main',
    description:
      'The team chat, a thread that somebody started there, a private chat of the caller, a thread for what happened outside, or a thread for one question of a task',
  })
  readonly kind: WakeUpPlaceView['kind'];

  @ApiProperty({
    type: String,
    nullable: true,
    example: null,
    description:
      'The thread that somebody started, the private chat, or the thread for a question of a task once it has a run',
  })
  readonly chatId: string | null;

  constructor({ id, place, runId }: Pick<WakeUpDto, 'id' | 'place' | 'runId'>) {
    this.kind = place.kind;
    this.chatId =
      place.kind === 'thread' || place.kind === 'private'
        ? place.chatId
        : // The thread for a question has the id of the wake-up that opened it.
          place.kind === 'question' && runId !== null
          ? id
          : null;
  }
}

export class WakeUpCauseResponseDto {
  @ApiProperty({ enum: WAKE_UP_CAUSES, example: 'routine' })
  readonly kind: WakeUpCauseView['kind'];

  @ApiProperty({
    example: 'Read the incidents',
    description: 'The title of the task or routine',
  })
  readonly subject: string;

  @ApiProperty({
    example: false,
    description:
      'It fell due while the agent was paused, or near or at its ceiling',
  })
  readonly late: boolean;

  constructor(cause: WakeUpCauseView) {
    this.kind = cause.kind;
    this.subject = cause.subject;
    this.late = cause.late;
  }
}

export class WakeUpResponseDto {
  @ApiProperty({ example: '3f8a1c6e-5d27-4b9a-8e40-7c1d2f6b9a35' })
  readonly id: string;

  @ApiProperty({ type: WakeUpPlaceResponseDto })
  readonly place: WakeUpPlaceResponseDto;

  @ApiProperty({
    type: WakeUpCauseResponseDto,
    isArray: true,
    description: 'Everything that woke it at once',
  })
  readonly causes: readonly WakeUpCauseResponseDto[];

  @ApiProperty({
    enum: WAKE_UP_STATES,
    example: 'ended',
    description:
      'It waits, was let go, started a run, ended, or came to nothing',
  })
  readonly state: WakeUpDto['state'];

  @ApiProperty({
    enum: [...WAKE_UP_RESULTS, null],
    type: String,
    nullable: true,
    example: 'quiet',
    description: 'Null until it ended. Quiet: it found nothing to say',
  })
  readonly outcome: WakeUpDto['outcome'];

  @ApiProperty({
    type: String,
    nullable: true,
    example: '3f8a1c6e-5d27-4b9a-8e40-7c1d2f6b9a35',
  })
  readonly runId: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  readonly requestedAt: Date;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  readonly closedAt: Date | null;

  constructor(wakeUp: WakeUpDto) {
    this.id = wakeUp.id;
    this.place = new WakeUpPlaceResponseDto(wakeUp);
    this.causes = wakeUp.causes.map((each) => new WakeUpCauseResponseDto(each));
    this.state = wakeUp.state;
    this.outcome = wakeUp.outcome;
    this.runId = wakeUp.runId;
    this.requestedAt = wakeUp.requestedAt;
    this.closedAt = wakeUp.closedAt;
  }
}

export class AgentSpendingResponseDto {
  @ApiProperty({ example: '2027-01', description: 'A calendar month in UTC' })
  readonly month: string;

  @ApiProperty({
    example: 12.4,
    description:
      'In US dollars. Counts what it does by itself, not the tasks it starts or its answers to people',
  })
  readonly spent: number;

  @ApiProperty({
    example: false,
    description: 'A run this month had no known price, so spent is about right',
  })
  readonly estimated: boolean;

  @ApiProperty({ example: 50, description: 'In US dollars' })
  readonly ceiling: number;

  @ApiProperty({
    example: false,
    description:
      'It starts nothing by itself until startsAgainAt, or until an admin raises the ceiling',
  })
  readonly atCeiling: boolean;

  @ApiProperty({
    example: false,
    description:
      'It is close to its ceiling, so its routines and follow-ups rest until startsAgainAt, or until an admin raises the ceiling by enough. It still answers people and questions from tasks. Never true together with atCeiling',
  })
  readonly resting: boolean;

  @ApiProperty({
    type: String,
    format: 'date-time',
    description: 'When the next month begins',
  })
  readonly startsAgainAt: Date;

  constructor(spending: AgentSpendingDto) {
    this.month = spending.month;
    this.spent = spending.spent;
    this.estimated = spending.estimated;
    this.ceiling = spending.ceiling;
    this.atCeiling = spending.atCeiling;
    this.resting = spending.resting;
    this.startsAgainAt = spending.startsAgainAt;
  }
}
