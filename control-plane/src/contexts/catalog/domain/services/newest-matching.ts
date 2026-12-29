import type {
  CatalogItem,
  CatalogKind,
} from '@catalog/domain/entities/catalog-item.entity';
import type { CatalogName } from '@catalog/domain/value-objects/catalog-name.vo';
import type { VersionConstraint } from '@catalog/domain/value-objects/version-constraint.vo';
import { firstOf } from '@shared-kernel/domain/item-at';

export type VersionMatch =
  | { readonly found: true; readonly item: CatalogItem }
  | { readonly found: false; readonly because: string };

export const newestMatching = (
  kind: CatalogKind,
  name: CatalogName,
  versions: readonly CatalogItem[],
  constraint: VersionConstraint,
): VersionMatch => {
  const newest = firstOf(
    versions
      .filter((each) => constraint.matches(each.metadata.version))
      .sort((a, b) => b.metadata.version.compare(a.metadata.version)),
  );

  if (newest) {
    return { found: true, item: newest };
  }

  if (versions.length === 0) {
    return {
      found: false,
      because: `Catalog has no ${kind} named ${name.value}.`,
    };
  }

  const available = versions.map((each) => each.metadata.version);
  const ceiling = constraint.majorCeilingBelow(available);
  const hint = ceiling
    ? `. In Spotlight, ${ceiling.written} accepts versions below ${ceiling.below.value} only. To accept later versions, use ${ceiling.instead}.`
    : '';

  return {
    found: false,
    because: `No version of catalog ${kind} ${name.value} matches ${constraint.value}. Available versions: ${available
      .map((each) => each.value)
      .join(', ')}${hint}`,
  };
};
