import type { MoneyDto } from '@replays/application/dto/replays.dto';
import type { RaisedCeiling } from '@replays/domain/value-objects/ceiling-raise.vo';

// The one action a start refused under a written ceiling, or a calibration paused on the month, offers: propose raising that ceiling to this.
export interface CeilingRaiseDto {
  readonly ceiling: RaisedCeiling;
  readonly to: MoneyDto;
  // The open pull request raising it, with its link once the host has it; null while none is open.
  readonly proposed: { readonly url: string | null } | null;
  // Why the last pull request proposed to raise it could not be opened; null unless that one failed.
  readonly failed: string | null;
}
