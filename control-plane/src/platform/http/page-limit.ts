import { BadRequestException } from '@nestjs/common';
import {
  LONGEST_PAGE,
  PAGE_LIMIT,
} from '@shared-kernel/application/dto/page.dto';

export const pageLimitOf = (raw: string | undefined): number => {
  const asked =
    raw === undefined ? PAGE_LIMIT : /^\d+$/.test(raw) ? Number(raw) : NaN;

  if (!Number.isInteger(asked) || asked < 1) {
    throw new BadRequestException('The page limit must be a positive integer.');
  }

  return Math.min(asked, LONGEST_PAGE);
};
