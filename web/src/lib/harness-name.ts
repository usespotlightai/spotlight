import type { HarnessResponseDto } from '@/lib/api';

export type NamedHarness = Pick<HarnessResponseDto, 'id' | 'name'>;

export const formatHarness = (
  harnesses: readonly NamedHarness[] | undefined,
  harness: string,
): string => harnesses?.find((each) => each.id === harness)?.name ?? harness;
