import type { MemoryScope } from '@memory/domain/value-objects/memory-scope.vo';

const quoted = (text: string): string => JSON.stringify(text);

/** The text of a memory file as Spotlight writes it: frontmatter for the repository and paths it is about, then the memory. */
export const memoryFileText = (body: string, scope: MemoryScope): string => {
  const { repository, paths } = scope;

  if (!repository) {
    return `${body}\n`;
  }

  const front = [
    `repository: ${quoted(repository.value)}`,
    ...(paths.length > 0
      ? ['paths:', ...paths.map((each) => `  - ${quoted(each.value)}`)]
      : []),
  ];

  return ['---', ...front, '---', body, ''].join('\n');
};
