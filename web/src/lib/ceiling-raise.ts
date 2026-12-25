import type { CeilingRaiseResponseDto } from '@/lib/api';
import { costTick } from '@/lib/chart';
import { t } from '@/lib/i18n';

const amountOf = (raise: CeilingRaiseResponseDto): string =>
  costTick(raise.to.amount, raise.to.currency);

export const proposeLabel = (raise: CeilingRaiseResponseDto): string =>
  t('stations.ceilingRaise.proposeRaise', { amount: amountOf(raise) });

export const searchRaiseNote = (raise: CeilingRaiseResponseDto): string =>
  t('stations.ceilingRaise.searchesNeedASearchCeiling', {
    amount: amountOf(raise),
  });

export const RAISE_PROPOSED = t(
  'stations.ceilingRaise.spotlightIsOpeningThePull',
);

export const RAISE_OPEN = t('stations.ceilingRaise.itsPullRequestIsOpen');

export const RAISE_DETAIL = t(
  'stations.ceilingRaise.mergingItsPullRequestRaises',
);
