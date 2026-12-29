import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class SendMessageRequestDto {
  @ApiPropertyOptional({
    type: String,
    format: 'uuid',
    description:
      'An id that the sender makes for this message. A message with an id that was already taken is not added again.',
  })
  readonly id?: string;

  @ApiPropertyOptional({
    type: Number,
    minimum: -1,
    description:
      'The position of the last note that the sender saw, or -1. The message is refused when another person or an agent added a note after it.',
  })
  readonly after?: number;

  @ApiProperty({
    example: 'Cap the retries at 500 while you are in there.',
    description:
      'Goes to the agent when its current turn ends. May be empty where files are attached.',
  })
  readonly body?: string;

  @ApiPropertyOptional({
    type: String,
    isArray: true,
    description: 'Uploads to attach, by the id each was granted',
  })
  readonly attachments?: string[];

  @ApiPropertyOptional({
    type: String,
    isArray: true,
    description:
      'The other people who wrote the shared draft with the sender, by user id',
  })
  readonly coAuthors?: string[];

  @ApiPropertyOptional({
    type: Number,
    nullable: true,
    example: 0,
    description:
      'The generation of the shared draft this sends. A second send of the same generation is refused, so the draft goes only once',
  })
  readonly draftGeneration?: number | null;
}

export class SendTaskMessageRequestDto extends SendMessageRequestDto {
  @ApiPropertyOptional({
    type: String,
    example: '0e2785ec-520b-4b30-8678-56cbd4061a3b',
    description:
      'The id of the station where the sender saw the task. The message is refused when the task is at another station.',
  })
  readonly stationId?: string;

  @ApiPropertyOptional({
    type: Boolean,
    example: false,
    description:
      'Whether it corrects the last answer that an agent gave on the task. A correction does not put the task on hold.',
  })
  readonly corrects?: boolean;
}
