import type { UsageLimitResponseDto } from '@/lib/api';
import { nonEmpty } from '@/lib/non-empty';
import { resetWordsOf } from '@/lib/run-waiting';

const KIND = /\b(weekly|session|daily|monthly|5-hour|opus|sonnet)\s+limit\b/i;

// Which limit the harness said the account hit: "its weekly limit", or "its usage limit" when it did not say.
const limitOf = (message: string): string => {
  const kind = KIND.exec(message)?.[1];

  return nonEmpty(kind) ? `its ${kind.toLowerCase()} limit` : 'its usage limit';
};

// One sentence for the whole workspace while a harness account's usage limit pauses agent work.
export const pausedWordsOf = (
  limit: UsageLimitResponseDto,
  now: Date = new Date(),
): string => {
  const at = resetWordsOf(limit.resetsAt, now);
  const resumes = limit.resetKnown
    ? `Resumes at ${at}.`
    : `It named no reset time, so Spotlight tries again at ${at}.`;

  return `Agent work is paused: the ${limit.harnessName} account hit ${limitOf(limit.message)}. ${resumes}`;
};
