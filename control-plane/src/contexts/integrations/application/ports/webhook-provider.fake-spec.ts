import type {
  Delivered,
  UnverifiedDelivery,
} from '@integrations/application/ports/webhook-provider.port';

/** The delivery as it is before anybody knows who sent it. */
export const unverified = (delivered: Delivered): UnverifiedDelivery => ({
  headers: delivered.headers,
  raw: delivered.raw,
  hasMoreValuesThan: () => false,
  read: () => delivered.body,
});
