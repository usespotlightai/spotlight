import { MEMORY_SCOPE_NAMES } from '@memory/application/dto/memory.dto';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

const ANSWER_EXAMPLE = '01a0f8b2-7e57-7c11-9d0a-3f1f0c7b2a10:4';

const ANSWER_DESCRIPTION =
  'The person’s answer or correction that it rests on, by the reference that the agent got with it. Needed in a chat of a named agent';

export class RememberRequestDto {
  @ApiProperty({ example: 'Uploads retry in the request, not from a queue.' })
  readonly body!: string;

  @ApiPropertyOptional({
    enum: MEMORY_SCOPE_NAMES,
    nullable: true,
    description: 'Where it applies; the run’s line when left out',
  })
  readonly scope?: string | null;

  @ApiPropertyOptional({
    type: String,
    isArray: true,
    example: ['api/src/uploads'],
    description:
      'Paths it is about, relative to the run’s working copy, each starting with the checkout folder',
  })
  readonly paths?: readonly string[];

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: ANSWER_EXAMPLE,
    description: ANSWER_DESCRIPTION,
  })
  readonly answer?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: 'delivery/upload-retries',
    description:
      'With an answer: the memory that this one takes the place of, by its key. Spotlight proposes to forget that one',
  })
  readonly replaces?: string | null;

  @ApiPropertyOptional({
    type: String,
    isArray: true,
    example: ['delivery/upload-retries'],
    description:
      'With an answer: memories about something alike that stay true beside this one, by their keys',
  })
  readonly beside?: readonly string[];
}

export class ForgetRequestDto {
  @ApiProperty({
    example: 'delivery/upload-retries',
    description: 'The memory to forget, by its key',
  })
  readonly key!: string;

  @ApiProperty({
    example: 'The uploads queue was removed in October.',
    description: 'Why the memory is wrong, for the person who reviews it',
  })
  readonly because!: string;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    example: ANSWER_EXAMPLE,
    description: ANSWER_DESCRIPTION,
  })
  readonly answer?: string | null;
}

export class ReadMemoryRequestDto {
  @ApiProperty({
    example: 'delivery/upload-retries',
    description: 'The memory to read, by its key',
  })
  readonly key!: string;
}

export class DeliveredMemoriesRequestDto {
  @ApiProperty({
    type: String,
    isArray: true,
    example: ['delivery/upload-retries'],
    description:
      'Memories the run showed its agent because the agent used a path they are about, by key',
  })
  readonly keys!: readonly string[];
}

export class RecallMemoriesRequestDto {
  @ApiProperty({ example: 'upload retries', description: 'Words to look for' })
  readonly words!: string;
}
