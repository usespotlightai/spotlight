import { MEMORY_SCOPE_NAMES } from '@memory/application/dto/memory.dto';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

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
