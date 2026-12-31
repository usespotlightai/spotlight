import type { MeaningfulWords } from '@memory/domain/services/resemblance';
import type { BriefingAbout } from '@memory/domain/value-objects/briefing-about.vo';
import type { MemoryRevisionId } from '@memory/domain/value-objects/memory-revision-id.vo';
import type { RecallWords } from '@memory/domain/value-objects/recall-words.vo';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';

export const MEMORY_RELEVANCE = Symbol('MEMORY_RELEVANCE');

export interface MemoryRelevancePort {
  rank(
    revisions: readonly MemoryRevisionId[],
    about: BriefingAbout,
  ): Promise<ReadonlyMap<string, number>>;

  /** How well each text answers what a run is about, by position; 0 for a text that does not. */
  rankTexts(
    texts: readonly string[],
    about: BriefingAbout,
  ): Promise<readonly number[]>;

  /** How well each text answers a recall, by position; 0 for a text it does not find. */
  recallTexts(
    texts: readonly string[],
    words: RecallWords,
  ): Promise<readonly number[]>;

  /** The words that carry the meaning of each text, by position. */
  wordsOf(texts: readonly string[]): Promise<readonly MeaningfulWords[]>;

  recall(
    teamId: TeamId,
    words: RecallWords,
    max: number,
    asOf: Date | null,
  ): Promise<readonly MemoryRevisionId[]>;
}
