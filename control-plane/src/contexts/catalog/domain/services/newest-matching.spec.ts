import { CatalogTool } from '@catalog/domain/entities/catalog-item.entity';
import { newestMatching } from '@catalog/domain/services/newest-matching';
import { CatalogName } from '@catalog/domain/value-objects/catalog-name.vo';
import { CatalogVersion } from '@catalog/domain/value-objects/catalog-version.vo';
import { VersionConstraint } from '@catalog/domain/value-objects/version-constraint.vo';
import { describe, expect, it } from 'vitest';

const NAME = CatalogName.of('web-search');

const answer = (constraint: string, versions: readonly string[]) => {
  const match = newestMatching(
    'tool',
    NAME,
    versions.map((version) =>
      CatalogTool.of(
        {
          name: NAME,
          version: CatalogVersion.of(version),
          description: 'Searches the web.',
        },
        [],
      ),
    ),
    VersionConstraint.of(constraint),
  );

  return match.found ? match.item.metadata.version.value : match.because;
};

describe('newestMatching', () => {
  it('is the newest version that matches', () => {
    expect(answer('~> 1', ['1.2.0', '1.10.0', '2.0.0'])).toBe('1.10.0');
  });

  it('says that the catalog has nothing of that name', () => {
    expect(answer('~> 1', [])).toBe('Catalog has no tool named web-search.');
  });

  it('says which versions there are', () => {
    expect(answer('~> 2.0', ['1.0.0', '1.1.0'])).toBe(
      'No version of catalog tool web-search matches ~> 2.0. Available versions: 1.0.0, 1.1.0',
    );
  });

  it.each([
    ['~> 1', ['0.9.0', '2.0.0'], '~> 1', '2.0.0', '>= 1.0'],
    ['~>0', ['1.0.0'], '~> 0', '1.0.0', '>= 0.0'],
    ['~> 3, != 4.0.0', ['4.0.0', '4.1.0'], '~> 3', '4.0.0', '>= 3.0'],
  ])(
    'says how to accept later versions where %s stops before %j',
    (constraint, versions, written, below, instead) => {
      expect(answer(constraint, versions)).toBe(
        `No version of catalog tool web-search matches ${constraint}. Available versions: ${versions.join(', ')}. In Spotlight, ${written} accepts versions below ${below} only. To accept later versions, use ${instead}.`,
      );
      // The advice, followed for that part, finds one.
      expect(versions).toContain(
        answer(constraint.replace(/~>\s*\d+/, instead), versions),
      );
    },
  );

  it.each([
    ['~> 2', ['1.0.0']],
    ['~> 1.0', ['2.0.0']],
    ['~> 1.0.0', ['2.0.0']],
    ['~> 1, < 2', ['2.0.0']],
    ['= 1', ['2.0.0']],
  ])('gives no such advice where it would not help: %s of %j', (...asked) => {
    expect(answer(...asked)).not.toContain('In Spotlight');
  });
});
