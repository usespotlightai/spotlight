import { ApiProperty } from '@nestjs/swagger';
import { MoneyResponseDto } from '@platform/http/dto/money.response.dto';
import type { CeilingRaiseDto } from '@replays/application/dto/ceiling-raise.dto';
import {
  RAISED_CEILINGS,
  type RaisedCeiling,
} from '@replays/domain/value-objects/ceiling-raise.vo';

export class CeilingRaiseResponseDto {
  @ApiProperty({
    enum: RAISED_CEILINGS,
    enumName: 'RaisedCeiling',
    description:
      'The written ceiling the start was refused under: the line’s or the station’s search ceiling, or the line’s replay_check ceiling',
  })
  readonly ceiling: RaisedCeiling;

  @ApiProperty({
    type: MoneyResponseDto,
    description:
      'What the refused start’s plan prices, rounded up to a whole amount: the ceiling a config pull request would raise it to',
  })
  readonly to: MoneyResponseDto;

  constructor(raise: CeilingRaiseDto) {
    this.ceiling = raise.ceiling;
    this.to = new MoneyResponseDto(raise.to);
  }
}

export class ProposeCeilingRaiseRequestDto {
  @ApiProperty({
    enum: RAISED_CEILINGS,
    enumName: 'RaisedCeiling',
    description:
      'The written ceiling a start was refused under, as the plan’s or searchability’s raise names it',
  })
  readonly ceiling!: RaisedCeiling;
}

export class CeilingRaiseProposedResponseDto {
  @ApiProperty({
    description:
      'The config pull request Spotlight opens on the line’s repository',
  })
  readonly pullRequestId: string;

  @ApiProperty({ type: CeilingRaiseResponseDto })
  readonly raise: CeilingRaiseResponseDto;

  constructor(pullRequestId: string, raise: CeilingRaiseDto) {
    this.pullRequestId = pullRequestId;
    this.raise = new CeilingRaiseResponseDto(raise);
  }
}
