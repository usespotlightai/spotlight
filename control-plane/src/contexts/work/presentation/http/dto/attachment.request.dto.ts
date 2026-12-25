import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class GrantRunAttachmentUploadRequestDto {
  @ApiProperty({ example: 'queue-stuck.png' })
  readonly name?: string;

  @ApiPropertyOptional({
    example: 'image/png',
    description: 'Left out where the browser could not tell',
  })
  readonly contentType?: string;

  @ApiProperty({ example: 48213, description: 'In bytes, at most 25 MB' })
  readonly size!: number;
}

export class GrantAttachmentUploadRequestDto extends GrantRunAttachmentUploadRequestDto {
  @ApiPropertyOptional({
    type: String,
    format: 'uuid',
    description:
      'The id of the file. With it, the same upload can be sent again. Left out, Spotlight makes one.',
  })
  readonly id?: string;
}
