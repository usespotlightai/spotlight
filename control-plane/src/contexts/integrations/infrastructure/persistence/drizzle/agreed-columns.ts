import { TokenDestinations } from '@integrations/domain/value-objects/token-destinations.vo';

export const agreedIn = (row: {
  readonly agreedOrigins: readonly string[] | null;
  readonly agreedTokenUrl: string | null;
}): TokenDestinations | null =>
  row.agreedOrigins
    ? TokenDestinations.rehydrate({
        origins: row.agreedOrigins,
        tokenUrl: row.agreedTokenUrl,
      })
    : null;
