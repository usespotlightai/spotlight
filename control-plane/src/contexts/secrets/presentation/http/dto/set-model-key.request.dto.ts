import { ApiProperty } from '@nestjs/swagger';

export class SetModelKeyRequestDto {
  @ApiProperty({
    example: 'sk-ant-api03-…',
    description:
      'An Anthropic or OpenAI API key. Spotlight checks it with its provider, encrypts it and never returns it',
    writeOnly: true,
  })
  readonly key!: string;
}
