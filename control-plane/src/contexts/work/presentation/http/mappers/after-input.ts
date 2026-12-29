import { BadRequestException } from '@nestjs/common';

export const afterInput = (value: unknown): number | null => {
  if (value === undefined) {
    return null;
  }

  if (typeof value === 'number' && Number.isInteger(value) && value >= -1) {
    return value;
  }

  throw new BadRequestException(
    'Field after must be the position of a note, or -1.',
  );
};
