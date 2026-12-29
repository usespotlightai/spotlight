import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

const TITLE = { example: 'Read the incidents', maxLength: 80 };

const INSTRUCTION = {
  example: 'Read the incidents that ended since last time.',
  maxLength: 4_000,
};

const AT = {
  type: String,
  format: 'date-time',
  description: 'For a follow-up: when it is due. Leave out cron then',
};

const CRON = {
  example: '0 8 * * 1-5',
  description:
    'For a routine: five cron fields. Two turns are at least 15 minutes apart. Leave out at then',
};

export class PlanRoutineRequestDto {
  @ApiProperty(TITLE)
  readonly title!: string;

  @ApiProperty(INSTRUCTION)
  readonly instruction!: string;

  @ApiPropertyOptional(AT)
  readonly at?: string;

  @ApiPropertyOptional(CRON)
  readonly cron?: string;

  @ApiPropertyOptional({
    example: 'Europe/Luxembourg',
    description: 'The time zone of the person. UTC when left out',
  })
  readonly timezone?: string;
}

export class ChangeRoutineRequestDto {
  @ApiPropertyOptional(TITLE)
  readonly title?: string;

  @ApiPropertyOptional(INSTRUCTION)
  readonly instruction?: string;

  @ApiPropertyOptional(AT)
  readonly at?: string;

  @ApiPropertyOptional(CRON)
  readonly cron?: string;

  @ApiPropertyOptional({ example: 'Europe/Luxembourg' })
  readonly timezone?: string;
}
