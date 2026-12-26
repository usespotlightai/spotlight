import { inertBlock } from '@memory/application/rendering/inert-markdown';
import type {
  MemoryChange,
  MemoryRetirement,
} from '@memory/domain/aggregates/memory-retirement.aggregate';

export const memoryRetirementTitle = (retirement: MemoryRetirement): string =>
  `Forget: ${retirement.key.value}`;

export const memoryRetirementBody = (retirement: MemoryRetirement): string =>
  [
    `Spotlight found that the memory \`${retirement.key.value}\` kept not helping, so this deletes \`${retirement.path}\`.`,
    '',
    inertBlock(retirement.reason),
    '',
    'Merge to forget it, or close to keep it.',
    '',
  ].join('\n');

/** What Spotlight says on the pull request it closed, since the team changed the memory. */
export const memoryRetirementClosedComment = (
  { key }: MemoryRetirement,
  change: MemoryChange,
): string => {
  const memory = `\`${key.value}\``;
  const why: Record<MemoryChange, string> = {
    rewritten: `the team changed ${memory} after it opened, and what Spotlight found was about the earlier text.`,
    moved: `the team moved ${memory} to another folder after it opened, so it deletes the memory's old file, not the one it is in now.`,
    removed: `${memory} is no longer in the team's memories, so there is nothing left to forget.`,
  };

  return `Spotlight closed this pull request: ${why[change]}`;
};

/** What Spotlight says on the pull request it leaves to the person who pushed to it. */
export const memoryRetirementLeftComment = (
  { key }: MemoryRetirement,
  change: MemoryChange,
): string => {
  const memory = `\`${key.value}\``;
  const why: Record<MemoryChange, string> = {
    rewritten: `The team changed ${memory} after this pull request opened, and what Spotlight found was about the earlier text.`,
    moved: `The team moved ${memory} to another folder after this pull request opened, so it deletes the memory's old file, not the one it is in now.`,
    removed: `${memory} is no longer in the team's memories.`,
  };

  return `${why[change]} Somebody pushed to this branch, so Spotlight leaves it open and no longer follows it.`;
};
