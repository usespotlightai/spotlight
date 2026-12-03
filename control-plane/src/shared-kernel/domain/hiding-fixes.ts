// The changes that hide a mistake instead of fixing it, shared by maintenance briefs and station searches.
export const hidingFixRules = (sayWhy: string): readonly string[] => [
  `- raise a limit or a timeout, such as a test timeout, a memory limit or a rate limit, unless you show that the limit itself is the cause and say why ${sayWhy};`,
  '- add a retry;',
  '- skip, remove or loosen a test or a check;',
  '- catch an error and ignore it.',
];
