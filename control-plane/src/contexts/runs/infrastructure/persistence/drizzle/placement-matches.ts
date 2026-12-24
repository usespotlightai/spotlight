import type { RunnerOffer } from '@shared-kernel/domain/value-objects/runner-offer.vo';
import { type SQL, type SQLWrapper, sql } from 'drizzle-orm';

// Keep in step with the labels of RunnerPlacement.matches.
export const everyLabelGroupMatches = (
  labelGroups: SQLWrapper,
  labels: readonly string[],
): SQL => sql`NOT EXISTS (
  SELECT 1 FROM jsonb_array_elements(${labelGroups}) AS label_group
  WHERE NOT (label_group ?| ARRAY[${sql.join(
    labels.map((each) => sql`${each}`),
    sql`, `,
  )}]::text[])
)`;

const imageSupported = (image: SQLWrapper, offer: RunnerOffer): SQL => {
  const running = offer.running;

  if (!running) {
    return sql`TRUE`;
  }

  return running.isDefault
    ? sql`(${image} IS NULL OR ${image} = ${running.image.value})`
    : sql`${image} = ${running.image.value}`;
};

const workingCopiesKept = (
  workingCopies: SQLWrapper,
  store: SQLWrapper,
  offer: RunnerOffer,
): SQL =>
  offer.keeps
    ? sql`(${workingCopies} = 'any' OR (${workingCopies} = 'store' AND ${store} = ${offer.keeps.value}))`
    : sql`${workingCopies} IN ('any', 'spotlight')`;

export interface PlacementColumns {
  readonly labelGroups: SQLWrapper;
  readonly image: SQLWrapper;
  readonly workingCopies: SQLWrapper;
  readonly workingCopyStore: SQLWrapper;
}

// Keep in step with RunnerPlacement.matches.
export const placementMatches = (
  columns: PlacementColumns,
  offer: RunnerOffer,
): SQL =>
  sql`(${everyLabelGroupMatches(columns.labelGroups, offer.values)} AND ${imageSupported(columns.image, offer)} AND ${workingCopiesKept(columns.workingCopies, columns.workingCopyStore, offer)})`;
