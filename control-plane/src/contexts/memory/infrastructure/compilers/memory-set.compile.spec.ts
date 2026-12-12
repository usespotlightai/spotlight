import { MemoryBody } from '@memory/domain/value-objects/memory-body';
import { MemoryFile } from '@memory/domain/value-objects/memory-file.vo';
import { MemoryPath } from '@memory/domain/value-objects/memory-path.vo';
import { MemoryScope } from '@memory/domain/value-objects/memory-scope.vo';
import { MemorySetCompiler } from '@memory/infrastructure/compilers/memory-set.compile';
import { Sha256ContentHash } from '@platform/hashing/sha256-content-hash';
import { firstOf } from '@shared-kernel/domain/item-at';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

const compiler = new MemorySetCompiler(new Sha256ContentHash());

const compiled = (files: Record<string, string>) =>
  compiler.compile({ line: null, station: null, source: null, files });

const problemsOf = (content: string) => {
  const result = compiled({ queues: content });

  return result.ok
    ? []
    : result.problems.map((each) => ({
        at: each.field.rendered,
        reason: each.reason,
      }));
};

const fileOf = (content: string) => {
  const result = compiled({ queues: content });

  if (!result.ok) {
    throw new Error(result.problems.map((each) => each.reason).join('; '));
  }

  const named = firstOf(result.files);

  if (!named) {
    throw new Error('compiled no file');
  }

  return named.file;
};

const BODY = fc
  .array(fc.stringMatching(/^[A-Za-z][A-Za-z ,.:'"#-]{0,40}[a-z.]$/), {
    minLength: 1,
    maxLength: 4,
  })
  .map((lines) => lines.join('\n'));
const REPOSITORY = fc
  .tuple(
    fc.stringMatching(/^[a-z][a-z0-9-]{0,10}$/),
    fc.stringMatching(/^[a-z][a-z0-9._-]{0,10}$/),
  )
  .map(([owner, name]) => `${owner}/${name}`);
const PATHS = fc.uniqueArray(
  fc.stringMatching(/^[a-z][a-z0-9_-]{0,8}(\/[a-z][a-z0-9_.-]{0,8}){0,2}$/),
  { maxLength: 4 },
);

describe('compiling memory files', () => {
  it('reads back what Spotlight writes: the body, its repository and its paths', () => {
    fc.assert(
      fc.property(
        BODY,
        fc.option(fc.tuple(REPOSITORY, PATHS), { nil: null }),
        (body, about) => {
          const text = MemoryFile.render({
            body: MemoryBody.of(body),
            scope: MemoryScope.of({
              teamId: TeamId.of('team_1'),
              repository: about && Repository.of(about[0]),
              paths: about?.[1].map((each) => MemoryPath.of(each)) ?? [],
            }),
          });
          const file = fileOf(text);

          expect(file.content).toBe(text);
          expect(file.body.value).toBe(MemoryBody.of(body).value);
          expect(file.repository?.value ?? null).toBe(about?.[0] ?? null);
          expect(file.paths.map((each) => each.value)).toEqual(
            about?.[1].map((each) => MemoryPath.of(each).value) ?? [],
          );
        },
      ),
    );
  });

  it('reads frontmatter with CRLF line ends and plain YAML', () => {
    const file = fileOf(
      '---\r\nrepository: acme/api\r\npaths: [src/uploads, src/queues]\r\n---\r\nUploads retry.\r\n',
    );

    expect(file.body.value).toBe('Uploads retry.');
    expect(file.repository?.value).toBe('acme/api');
    expect(file.paths.map((each) => each.value)).toEqual([
      'src/uploads',
      'src/queues',
    ]);
  });

  it('reads back a memory with no repository whose first line is ---, as it is', () => {
    const body = MemoryBody.of('---\nrepository: a/b\n---\nhi');
    const file = fileOf(
      MemoryFile.render({
        body,
        scope: MemoryScope.of({ teamId: TeamId.of('team_1') }),
      }),
    );

    expect(file.body.value).toBe(body.value);
    expect(file.repository).toBeNull();
  });

  it('reads an empty frontmatter block as frontmatter with nothing in it', () => {
    for (const content of [
      '---\n---\nBody',
      '---\r\n---\r\nBody',
      '---\n\n---\nBody',
    ]) {
      expect(fileOf(content).body.value).toBe('Body');
    }
  });

  it('names what is wrong with a file, where it is wrong', () => {
    expect(problemsOf('---\nrepository: [\n---\nUploads retry.\n')).toEqual([
      {
        at: 'files.queues',
        reason: 'starts with frontmatter that is not YAML between --- lines',
      },
    ]);
    expect(problemsOf('---\n- acme/api\n---\nUploads retry.\n')).toEqual([
      {
        at: 'files.queues',
        reason: 'has frontmatter that maps repository and paths',
      },
    ]);
    expect(
      problemsOf('---\nrepository: acme/api\nowner: me\n---\nUploads retry.\n'),
    ).toEqual([
      {
        at: 'files.queues',
        reason: 'has only repository and paths in its frontmatter, not owner',
      },
    ]);
    expect(problemsOf('---\nrepository: 3\n---\nUploads retry.\n')).toEqual([
      {
        at: 'files.queues',
        reason: 'names its repository as owner/name',
      },
    ]);
    expect(problemsOf('---\nrepository: acme\n---\nUploads retry.\n')).toEqual([
      {
        at: 'files.queues',
        reason: 'names its repository as owner/name, not acme',
      },
    ]);
    expect(
      problemsOf(
        '---\nrepository: acme/api\npaths: src\n---\nUploads retry.\n',
      ),
    ).toEqual([
      {
        at: 'files.queues.paths',
        reason: 'lists the paths it is about as strings',
      },
    ]);
    expect(
      problemsOf(
        '---\nrepository: acme/api\npaths: ["../up"]\n---\nUploads retry.\n',
      ),
    ).toEqual([
      {
        at: 'files.queues.paths',
        reason:
          'lists paths of 1 to 500 characters inside its repository, not ../up',
      },
    ]);
    expect(
      problemsOf(
        '---\nrepository: acme/api\npaths: ["..", 5]\n---\nUploads retry.\n',
      ),
    ).toEqual([
      {
        at: 'files.queues.paths',
        reason: 'lists the paths it is about as strings',
      },
    ]);
    expect(problemsOf('---\npaths: [src]\n---\nUploads retry.\n')).toEqual([
      {
        at: 'files.queues.paths',
        reason: 'names the repository its paths are in',
      },
    ]);
    expect(problemsOf('---\nrepository: acme/api\n---\n  \n')).toEqual([
      {
        at: 'files.queues',
        reason:
          'says what to remember in 1 to 1,000 characters after its frontmatter',
      },
    ]);
  });
});
