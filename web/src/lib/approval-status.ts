import { t } from '@/lib/i18n';

export type ApprovalStatus = 'pending' | 'working' | 'approved' | 'dismissed';

export const WAITING_FOR_YOU = t('inbox.approvalStatus.waitingForYou');

export const NO_LONGER_APPLIES = t('inbox.approvalStatus.noLongerApplies');

export const DISMISSED = t('inbox.approvalStatus.dismissed');
