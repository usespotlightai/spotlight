import type { MemoryRelevancePort } from '@memory/application/ports/memory-relevance.port';
import type { BriefingAbout } from '@memory/domain/value-objects/briefing-about.vo';
import { MemoryRevisionId } from '@memory/domain/value-objects/memory-revision-id.vo';
import type { RecallWords } from '@memory/domain/value-objects/recall-words.vo';
import { memoryRevision } from '@memory/infrastructure/persistence/drizzle/schemas/memory.schema';
import { standingAsOf } from '@memory/infrastructure/persistence/drizzle/standing-memory-rows';
import { Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import type { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { and, asc, desc, eq, inArray, type SQL, sql } from 'drizzle-orm';

const document = sql`to_tsvector('english', ${memoryRevision.body})`;

const anyOfAbout = (about: BriefingAbout): SQL =>
  sql`nullif(replace(plainto_tsquery('english', ${about.value})::text, '&', '|'), '')::tsquery`;

const recallOf = (words: RecallWords): SQL =>
  sql`websearch_to_tsquery('english', ${words.value})`;

interface RankedText extends Record<string, unknown> {
  readonly at: number;
  readonly rank: number;
}

@Injectable()
export class DrizzleMemoryRelevance implements MemoryRelevancePort {
  constructor(private readonly context: DrizzleContext) {}

  async rank(
    revisions: readonly MemoryRevisionId[],
    about: BriefingAbout,
  ): Promise<ReadonlyMap<string, number>> {
    if (revisions.length === 0 || about.isEmpty) {
      return new Map();
    }

    const anyOf = anyOfAbout(about);
    const rows = await this.context.db
      .select({
        id: memoryRevision.id,
        rank: sql<number>`ts_rank(${document}, ${anyOf})`.mapWith(Number),
      })
      .from(memoryRevision)
      .where(
        and(
          inArray(
            memoryRevision.id,
            revisions.map((each) => each.value),
          ),
          sql`${document} @@ ${anyOf}`,
        ),
      );

    return new Map(rows.map((row) => [row.id, row.rank]));
  }

  rankTexts(
    texts: readonly string[],
    about: BriefingAbout,
  ): Promise<readonly number[]> {
    return about.isEmpty
      ? Promise.resolve(texts.map(() => 0))
      : this.ranked(texts, anyOfAbout(about));
  }

  recallTexts(
    texts: readonly string[],
    words: RecallWords,
  ): Promise<readonly number[]> {
    return this.ranked(texts, recallOf(words));
  }

  private async ranked(
    texts: readonly string[],
    query: SQL,
  ): Promise<readonly number[]> {
    if (texts.length === 0) {
      return [];
    }

    const result = await this.context.db.execute<RankedText>(
      sql`select text.at::int as at, ts_rank(to_tsvector('english', text.body), ${query})::float8 as rank
        from unnest(array[${sql.join(
          texts.map((each) => sql`${each}`),
          sql`, `,
        )}]::text[]) with ordinality as text(body, at)
        where to_tsvector('english', text.body) @@ ${query}`,
    );
    const ranks = new Map(result.rows.map((row) => [row.at, row.rank]));

    return texts.map((_, index) => ranks.get(index + 1) ?? 0);
  }

  async recall(
    teamId: TeamId,
    words: RecallWords,
    max: number,
    asOf: Date | null,
  ): Promise<readonly MemoryRevisionId[]> {
    const query = recallOf(words);
    const rows = await this.context.db
      .select({ id: memoryRevision.id })
      .from(memoryRevision)
      .where(
        and(
          eq(memoryRevision.teamId, teamId.value),
          standingAsOf(asOf),
          sql`${document} @@ ${query}`,
        ),
      )
      .orderBy(
        desc(sql`ts_rank(${document}, ${query})`),
        desc(memoryRevision.stoodFrom),
        asc(memoryRevision.id),
      )
      .limit(max);

    return rows.map((row) => MemoryRevisionId.of(row.id));
  }
}
