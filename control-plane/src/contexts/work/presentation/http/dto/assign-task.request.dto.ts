import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class AssignTaskRequestDto {
  @ApiProperty({
    example: 'a17c4e02-9b3d-4f61-8e5a-0c2d7b9f4a13',
    nullable: true,
    type: String,
    description:
      'The team member to assign it to, or null to leave it unclaimed',
  })
  readonly assigneeId!: string | null;

  @ApiPropertyOptional({
    nullable: true,
    type: String,
    description:
      'The assignee the change was based on, or null for none. When someone else changed it since, Spotlight answers 409. Left out for no check.',
  })
  readonly expectedAssigneeId?: string | null;
}
