import type { MemoryRemembering } from '@memory/application/commands/remember.command';

export type MemoryLesson =
  | (MemoryRemembering & {
      readonly kind: 'remember';
      readonly replaces: string | null;
      readonly beside: readonly string[];
    })
  | { readonly kind: 'forget'; readonly key: string; readonly because: string };

export class LearnCommand {
  constructor(
    readonly runId: string,
    readonly runnerId: string,
    readonly answer: string,
    readonly lesson: MemoryLesson,
  ) {}
}
