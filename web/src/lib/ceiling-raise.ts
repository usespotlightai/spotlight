import type { CeilingRaiseResponseDto } from '@/lib/api';
import { costTick } from '@/lib/chart';

const amountOf = (raise: CeilingRaiseResponseDto): string =>
  costTick(raise.to.amount, raise.to.currency);

export const proposeLabel = (raise: CeilingRaiseResponseDto): string =>
  `Propose ${amountOf(raise)}`;

export const searchRaiseNote = (raise: CeilingRaiseResponseDto): string =>
  `Searches need a search ceiling of ${amountOf(raise)}.`;

export const RAISE_PROPOSED = 'Spotlight is opening the pull request.';

export const RAISE_OPEN = 'Its pull request is open.';

export const RAISE_DETAIL = 'Merging its pull request raises it.';
