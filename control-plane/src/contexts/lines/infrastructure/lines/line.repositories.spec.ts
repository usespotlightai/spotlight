import { compileLine } from '@lines/infrastructure/lines/line.compile.fake-spec';
import { dottedOf } from '@shared-kernel/domain/value-objects/field-path.fake-spec';
import { describe, expect, it } from 'vitest';

const STATIONS = [
  { key: 'backlog', name: 'Backlog', kind: 'backlog' },
  { key: 'build', name: 'Build', harness: 'dev' },
  { key: 'completed', name: 'Completed', kind: 'completed' },
];

const CHECKING_STATIONS = [
  STATIONS[0],
  {
    key: 'build',
    name: 'Build',
    harness: 'dev',
    check: 'npm test',
    diffs: true,
  },
  STATIONS[2],
];

type Named = { name: string; image?: string; setup?: string };

const compiled = (
  repositories?: readonly (string | Named)[],
  stations: readonly unknown[] = STATIONS,
) =>
  compileLine({
    key: 'delivery',
    name: 'Delivery',
    ...(repositories
      ? {
          repositories: repositories.map((each) =>
            typeof each === 'string' ? { name: each } : each,
          ),
        }
      : {}),
    stations,
  });

const read = (...args: Parameters<typeof compiled>) => {
  const parsed = compiled(...args);

  if (!parsed.ok) {
    throw new Error(parsed.problems.map((each) => each.reason).join(', '));
  }

  return parsed.line;
};

const invalidAt = (...args: Parameters<typeof compiled>) => {
  const parsed = compiled(...args);

  if (parsed.ok) {
    throw new Error('was not rejected');
  }

  return parsed.problems.map((each) => dottedOf(each.field));
};

const DIGEST = `sha256:${'c'.repeat(64)}`;

describe('the repositories a line works', () => {
  it('reads each one it names', () => {
    expect(
      read(['acme/api', 'acme/web']).repositories.entries.map(
        (each) => each.repository.value,
      ),
    ).toEqual(['acme/api', 'acme/web']);
  });

  it('reads a line that names none', () => {
    expect(read().repositories.entries).toEqual([]);
  });

  it('reads the image a repository is worked in and how its checkout is made ready', () => {
    const line = read([
      {
        name: 'acme/api',
        image: `ghcr.io/acme/api@${DIGEST}`,
        setup: 'npm ci',
      },
      { name: 'acme/web' },
    ]);

    expect(line.repositories.image?.value).toBe(`ghcr.io/acme/api@${DIGEST}`);
    expect(line.repositories.entries[0]?.setup?.value).toBe('npm ci');
    expect(line.repositories.entries[1]?.image).toBeNull();
    expect(line.repositories.entries[1]?.setup).toBeNull();
  });

  it('reads a setup of many lines as written', () => {
    const line = read([
      { name: 'acme/api', setup: 'set -e\nnpm ci\nnpm run build\n' },
    ]);

    expect(line.repositories.entries[0]?.setup?.value).toBe(
      'set -e\nnpm ci\nnpm run build\n',
    );
  });

  it('rejects one that is not named owner/name', () => {
    expect(invalidAt(['not-a-repo'])).toEqual(['repositories.0.name']);
  });

  it('rejects an image that is no image reference, where the line names it', () => {
    expect(
      invalidAt(['acme/api', { name: 'acme/web', image: 'Not An Image' }]),
    ).toEqual(['repositories.1.image']);
  });

  it('rejects a setup longer than 65536 characters, where the line names it', () => {
    expect(
      invalidAt([{ name: 'acme/api', setup: 'x'.repeat(65_537) }]),
    ).toEqual(['repositories.0.setup']);
  });

  it('rejects two repositories that share a name', () => {
    const parsed = compiled(['acme/api', 'other/api']);

    expect(parsed.ok).toBe(false);
    expect(parsed.ok ? undefined : parsed.problems[0]?.reason).toContain('api');
  });

  it('rejects repositories naming different images', () => {
    expect(
      invalidAt([
        { name: 'acme/api', image: 'ghcr.io/acme/api:1' },
        { name: 'acme/web', image: 'ghcr.io/acme/web:1' },
      ]),
    ).toEqual(['repositories']);
  });

  it('reads, where a station checks its layers, a repository that does not say how its checkout is made ready', () => {
    expect(
      read(
        [{ name: 'acme/api', setup: 'npm ci' }, { name: 'acme/web' }],
        CHECKING_STATIONS,
      ).repositories.entries.map((each) => each.setup?.value ?? null),
    ).toEqual(['npm ci', null]);
  });

  it('reads a line whose checking station works only repositories that say how they are made ready', () => {
    expect(
      read([{ name: 'acme/api', setup: 'npm ci' }], CHECKING_STATIONS)
        .repositories.entries,
    ).toHaveLength(1);
  });
});
