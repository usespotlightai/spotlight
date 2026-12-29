import { InvalidCatalogEntryError } from '@catalog/domain/exceptions/invalid-catalog-entry.error';
import { CatalogVersion } from '@catalog/domain/value-objects/catalog-version.vo';
import { itemAt } from '@shared-kernel/domain/item-at';

const OPERATORS = ['=', '!=', '>', '>=', '<', '<=', '~>'] as const;

type Operator = (typeof OPERATORS)[number];

const CLAUSE =
  /^(=|!=|>=|<=|>|<|~>)?\s*(0|[1-9][0-9]*)(?:\.(0|[1-9][0-9]*))?(?:\.(0|[1-9][0-9]*))?$/;

interface Clause {
  readonly operator: Operator;
  readonly version: CatalogVersion;
  readonly segments: number;
}

const EXAMPLE = 'such as ~> 1.2 or >= 1.0, < 2.0';

const clauseOf = (raw: string): Clause => {
  const found = CLAUSE.exec(raw.trim());

  if (!found) {
    throw new InvalidCatalogEntryError(
      'version',
      `Catalog version "${raw.trim()}" must be a version constraint, ${EXAMPLE}.`,
    );
  }

  const written = itemAt(found, 1) ?? '=';
  const major = itemAt(found, 2);
  const minor = itemAt(found, 3);
  const patch = itemAt(found, 4);
  const segments = [major, minor, patch].filter(
    (each) => each !== undefined,
  ).length;

  return {
    operator: OPERATORS.find((each) => each === written) ?? '=',
    version: CatalogVersion.at(
      Number(major),
      Number(minor ?? 0),
      Number(patch ?? 0),
    ),
    segments,
  };
};

const pessimisticCeiling = ({ version, segments }: Clause): CatalogVersion =>
  segments === 3
    ? CatalogVersion.at(version.major, version.minor + 1)
    : CatalogVersion.at(version.major + 1);

/** A `~> 1` that alone keeps out a version that exists. Terraform would take it, Spotlight stops at the next major. */
export interface MajorCeiling {
  readonly written: string;
  readonly below: CatalogVersion;
  readonly instead: string;
}

const satisfies = (clause: Clause, version: CatalogVersion): boolean => {
  const against = version.compare(clause.version);

  switch (clause.operator) {
    case '=':
      return against === 0;
    case '!=':
      return against !== 0;
    case '>':
      return against > 0;
    case '>=':
      return against >= 0;
    case '<':
      return against < 0;
    case '<=':
      return against <= 0;
    case '~>':
      return against >= 0 && version.compare(pessimisticCeiling(clause)) < 0;
  }
};

export class VersionConstraint {
  private constructor(
    readonly value: string,
    private readonly clauses: readonly Clause[],
  ) {}

  static of(raw: string): VersionConstraint {
    const trimmed = raw.trim();

    if (trimmed === '') {
      throw new InvalidCatalogEntryError(
        'version',
        `Set a catalog version constraint, ${EXAMPLE}.`,
      );
    }

    return new VersionConstraint(trimmed, trimmed.split(',').map(clauseOf));
  }

  matches(version: CatalogVersion): boolean {
    return this.clauses.every((each) => satisfies(each, version));
  }

  majorCeilingBelow(versions: readonly CatalogVersion[]): MajorCeiling | null {
    for (const clause of this.clauses) {
      const { major } = clause.version;
      const below = pessimisticCeiling(clause);

      if (
        clause.operator === '~>' &&
        clause.segments === 1 &&
        versions.some(
          (version) =>
            version.compare(below) >= 0 &&
            this.clauses.every(
              (each) => each === clause || satisfies(each, version),
            ),
        )
      ) {
        return { written: `~> ${major}`, below, instead: `>= ${major}.0` };
      }
    }

    return null;
  }

  toString(): string {
    return this.value;
  }
}
