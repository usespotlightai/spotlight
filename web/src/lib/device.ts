import { t } from '@/lib/i18n';

export type DeviceStatus = 'pending' | 'approved' | 'denied';

export type DeviceDecision = 'approve' | 'deny';

export const DEVICE_PATH = '/device';

export const TOO_MANY_ATTEMPTS = t('common.device.sorryThereWereTooMany');

export const devicePath = (userCode: string): string =>
  `${DEVICE_PATH}?user_code=${encodeURIComponent(userCode)}`;

export const enteredUserCode = (typed: string): string =>
  typed.replace(/[^a-z0-9]/gi, '').toUpperCase();

export const shownUserCode = (userCode: string): string => {
  const code = enteredUserCode(userCode);

  return code.length === 8 ? `${code.slice(0, 4)}-${code.slice(4)}` : code;
};
