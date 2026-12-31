import { ApiProperty } from '@nestjs/swagger';

export class ChooseDefaultAgentRequestDto {
  @ApiProperty({
    type: String,
    nullable: true,
    example: 'juno',
    description:
      'The key of an agent of the team. With null, people look after the tasks.',
  })
  readonly agent!: string | null;
}
