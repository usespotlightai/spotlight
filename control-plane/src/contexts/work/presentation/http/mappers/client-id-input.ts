import { BadRequestException } from '@nestjs/common';

const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;

export const clientIdInput = (value: unknown): string | null => {
  if (value === undefined) {
    return null;
  }

  if (typeof value === 'string' && UUID.test(value)) {
    return value;
  }

  throw new BadRequestException('Field id must be a lower case UUID.');
};
