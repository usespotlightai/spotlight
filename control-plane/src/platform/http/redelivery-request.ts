import { BadRequestException } from '@nestjs/common';
import { MAX_REDELIVERY_LIMIT } from '@platform/events/event-delivery';
import { isoTimeOf } from '@platform/http/iso-time';

// The since and the limit of a request to send dead letters again.
export const redeliverySinceOf = (raw: unknown): Date => {
  if (typeof raw !== 'string') {
    throw new BadRequestException(
      'Sorry, the body must give since as an ISO 8601 time, as in {"since": "2026-11-01T00:00:00Z"}.',
    );
  }

  return isoTimeOf('since', raw);
};

export const redeliveryLimitOf = (
  raw: unknown,
  max = MAX_REDELIVERY_LIMIT,
): number | undefined => {
  if (raw === undefined || raw === null) {
    return undefined;
  }

  if (
    typeof raw !== 'number' ||
    !Number.isInteger(raw) ||
    raw < 1 ||
    raw > max
  ) {
    throw new BadRequestException(
      `Sorry, limit must be a whole number from 1 to ${max}.`,
    );
  }

  return raw;
};
