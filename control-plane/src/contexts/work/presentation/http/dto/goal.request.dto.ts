import { ApiProperty } from '@nestjs/swagger';

export class SeenGoalTermsRequestDto {
  @ApiProperty({ description: 'What done means, as the caller read it' })
  readonly doneWhen?: string;

  @ApiProperty({ type: [String] })
  readonly lineIds?: string[];

  @ApiProperty({ example: 200, description: 'In whole US dollars' })
  readonly budgetDollars?: number;
}
