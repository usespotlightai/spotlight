import type { RoutineView } from '@agents/application/ports/routines.port';
import { ROUTINE_AUTHORS } from '@agents/domain/value-objects/routine-author.vo';
import { ROUTINE_STATES } from '@agents/domain/value-objects/routine-state';
import { ROUTINE_PLACES } from '@agents/domain/value-objects/wake-up-place.vo';
import { ApiProperty } from '@nestjs/swagger';

export class RoutineAuthorResponseDto {
  @ApiProperty({ enum: ROUTINE_AUTHORS, example: 'person' })
  readonly kind: RoutineView['by']['kind'];

  @ApiProperty({
    type: String,
    nullable: true,
    example: '3f8a1c6e-5d27-4b9a-8e40-7c1d2f6b9a35',
    description: 'The run of the agent, or the person; null for Terraform',
  })
  readonly id: string | null;

  constructor(by: RoutineView['by']) {
    this.kind = by.kind;
    this.id = by.id;
  }
}

export class RoutinePlaceResponseDto {
  @ApiProperty({
    enum: ROUTINE_PLACES,
    example: 'main',
    description:
      'The team chat, a private chat of the caller, or a thread for what happened outside',
  })
  readonly kind: RoutineView['place']['kind'];

  @ApiProperty({
    type: String,
    nullable: true,
    example: null,
    description: 'The private chat',
  })
  readonly chatId: string | null;

  constructor(place: RoutineView['place']) {
    this.kind = place.kind;
    this.chatId = place.kind === 'private' ? place.chatId : null;
  }
}

export class PlannedRoutineResponseDto {
  @ApiProperty({ example: '3f8a1c6e-5d27-4b9a-8e40-7c1d2f6b9a35' })
  readonly id: string;

  @ApiProperty({ example: 'Read the incidents' })
  readonly title: string;

  @ApiProperty({ example: 'Read the incidents that ended since last time.' })
  readonly instruction: string;

  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    description: 'When a follow-up is due; null for a routine',
  })
  readonly at: Date | null;

  @ApiProperty({
    type: String,
    nullable: true,
    example: '0 8 * * 1-5',
    description:
      'When it repeats; null for a follow-up, and for one that an event starts',
  })
  readonly cron: string | null;

  @ApiProperty({
    type: String,
    nullable: true,
    example: null,
    description: 'The event that starts it; null for one with a time',
  })
  readonly on: string | null;

  @ApiProperty({ example: 'Europe/Luxembourg' })
  readonly timezone: string;

  @ApiProperty({ type: RoutinePlaceResponseDto })
  readonly place: RoutinePlaceResponseDto;

  @ApiProperty({
    enum: ROUTINE_STATES,
    example: 'active',
    description: 'Paused: it stopped itself after three turns that failed',
  })
  readonly state: RoutineView['state'];

  @ApiProperty({
    type: RoutineAuthorResponseDto,
    description: 'Who planned it',
  })
  readonly by: RoutineAuthorResponseDto;

  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    description: 'Null for one that is paused or that an event starts',
  })
  readonly nextDueAt: Date | null;

  constructor(routine: RoutineView) {
    this.id = routine.id;
    this.title = routine.title;
    this.instruction = routine.instruction;
    this.at = 'at' in routine.schedule ? routine.schedule.at : null;
    this.cron = 'cron' in routine.schedule ? routine.schedule.cron : null;
    this.on = 'on' in routine.schedule ? routine.schedule.on : null;
    this.timezone = routine.timezone;
    this.place = new RoutinePlaceResponseDto(routine.place);
    this.state = routine.state;
    this.by = new RoutineAuthorResponseDto(routine.by);
    this.nextDueAt = routine.nextDueAt;
  }
}
