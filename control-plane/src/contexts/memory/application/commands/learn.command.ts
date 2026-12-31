import type { MemoryRemembering } from '@memory/application/commands/remember.command';

export type MemoryLesson =
  | (MemoryRemembering & {
      readonly kind: 'remember';
      // The memory that it takes the place of, by its key.
      readonly replaces: string | null;
      // Memories about something alike that stay true, by their keys.
      readonly beside: readonly string[];
    })
  | { readonly kind: 'forget'; readonly key: string; readonly because: string };

export class LearnCommand {
  constructor(
    readonly runId: string,
    readonly runnerId: string,
    // The person's answer or correction, by the reference that the agent got with it.
    readonly answer: string,
    readonly lesson: MemoryLesson,
  ) {}
}
