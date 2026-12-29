import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class PublishArtifactRequestDto {
  @ApiProperty({
    example: '5f0c1d84-9c2e-4c8b-9a3d-2b7e6d5a1f47',
    description: 'The id of the file, once the run uploaded it',
  })
  readonly file?: string;

  @ApiPropertyOptional({
    example: 'Release notes',
    description:
      'Left out, the name of the file. The same title in the same chat makes a new version',
  })
  readonly title?: string;
}
