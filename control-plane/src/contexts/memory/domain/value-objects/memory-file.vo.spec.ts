import { InvalidMemoryFileError } from '@memory/domain/exceptions/invalid-memory-file.error';
import { MemoryBody } from '@memory/domain/value-objects/memory-body';
import {
  MemoryFile,
  type MemoryFrontmatterDecoder,
} from '@memory/domain/value-objects/memory-file.vo';
import { MemoryPath } from '@memory/domain/value-objects/memory-path.vo';
import { MemoryScope } from '@memory/domain/value-objects/memory-scope.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

const DIGEST = 'a'.repeat(64);

const scopeOf = (
  repository: Repository | null = null,
  paths: readonly MemoryPath[] = [],
): MemoryScope =>
  MemoryScope.of({ teamId: TeamId.of('team_1'), repository, paths });

/** Decodes the frontmatter Spotlight renders: `key: "json"` and `  - "json"` lines. */
const decoded: MemoryFrontmatterDecoder = (front) => {
  const value: Record<string, unknown> = {};
  let list: unknown[] | null = null;

  for (const line of front.split(/\r?\n/).filter((each) => each !== '')) {
    const item = /^ {2}- (.+)$/.exec(line);
    const entry = /^([a-z]+): (.+)$/.exec(line);
    const opening = /^([a-z]+):$/.exec(line);

    if (item && list) {
      list.push(JSON.parse(item[1]));
    } else if (entry) {
      value[entry[1]] = JSON.parse(entry[2]);
      list = null;
    } else if (opening) {
      list = [];
      value[opening[1]] = list;
    } else {
      return { decoded: false };
    }
  }

  return { decoded: true, value };
};

const parsed = (content: string): MemoryFile =>
  MemoryFile.parse({ content, digest: DIGEST, decode: decoded });

const problemOf = (content: string, decode = decoded) => {
  try {
    MemoryFile.parse({ content, digest: DIGEST, decode });
  } catch (error) {
    if (error instanceof InvalidMemoryFileError) {
      return { problem: error.problem, because: error.because };
    }
    throw error;
  }

  return null;
};

const BODY = fc
  .array(fc.stringMatching(/^[A-Za-z][A-Za-z ,.:'"#-]{0,40}[a-z.]$/), {
    minLength: 1,
    maxLength: 4,
  })
  .map((lines) => MemoryBody.of(lines.join('\n')));
const REPOSITORY = fc
  .tuple(
    fc.stringMatching(/^[a-z][a-z0-9-]{0,10}$/),
    fc.stringMatching(/^[a-z][a-z0-9._-]{0,10}$/),
  )
  .map(([owner, name]) => Repository.of(`${owner}/${name}`));
const PATHS = fc
  .uniqueArray(
    fc.stringMatching(/^[a-z][a-z0-9_-]{0,8}(\/[a-z][a-z0-9_.-]{0,8}){0,2}$/),
    { maxLength: 4 },
  )
  .map((each) => each.map((path) => MemoryPath.of(path)));

describe('a memory file', () => {
  it('writes only the memory, ending in a newline, when it is about no repository', () => {
    expect(
      MemoryFile.render({
        body: MemoryBody.of('Uploads retry.\nNever from a queue.'),
        scope: scopeOf(),
      }),
    ).toBe('Uploads retry.\nNever from a queue.\n');
  });

  it('writes its repository, and its paths only when it has some, as frontmatter', () => {
    const repository = Repository.of('acme/api');
    const body = MemoryBody.of('Uploads retry.');

    expect(MemoryFile.render({ body, scope: scopeOf(repository) })).toBe(
      '---\nrepository: "acme/api"\n---\nUploads retry.\n',
    );
    expect(
      MemoryFile.render({
        body,
        scope: scopeOf(repository, [
          MemoryPath.of('src/uploads'),
          MemoryPath.of('src/queues'),
        ]),
      }),
    ).toBe(
      '---\nrepository: "acme/api"\npaths:\n  - "src/uploads"\n  - "src/queues"\n---\nUploads retry.\n',
    );
  });

  it('reads back what it writes, byte for byte', () => {
    fc.assert(
      fc.property(
        BODY,
        fc.option(fc.tuple(REPOSITORY, PATHS), { nil: null }),
        (body, about) => {
          const text = MemoryFile.render({
            body,
            scope: scopeOf(about?.[0] ?? null, about?.[1] ?? []),
          });
          const file = parsed(text);

          expect(file.content).toBe(text);
          expect(file.body.equals(body)).toBe(true);
          expect(file.repository?.value ?? null).toBe(about?.[0].value ?? null);
          expect(file.paths.map((each) => each.value)).toEqual(
            about?.[1].map((each) => each.value) ?? [],
          );
          expect(
            MemoryFile.render({
              body: file.body,
              scope: scopeOf(file.repository, file.paths),
            }),
          ).toBe(text);
        },
      ),
    );
  });

  it('reads back a memory with no repository whose first line is ---, as it is', () => {
    for (const body of [
      '---\nrepository: a/b\n---\nhi',
      '---\nfoo: 1\n---\nhi',
      '---\n---\nx',
      '---\n---',
      '---\r\nhi',
    ]) {
      const text = MemoryFile.render({
        body: MemoryBody.of(body),
        scope: scopeOf(),
      });
      const file = parsed(text);

      expect(file.body.value).toBe(MemoryBody.of(body).value);
      expect(file.repository).toBeNull();
      expect(file.paths).toEqual([]);
      expect(MemoryFile.render({ body: file.body, scope: scopeOf() })).toBe(
        text,
      );
    }
  });

  it('reads a file with CRLF line ends, or none at its end', () => {
    const file = parsed(
      '---\r\nrepository: "acme/api"\r\npaths:\r\n  - "src"\r\n---\r\nUploads retry.\r\n',
    );

    expect(file.body.value).toBe('Uploads retry.');
    expect(file.repository?.value).toBe('acme/api');
    expect(file.paths.map((each) => each.value)).toEqual(['src']);
    expect(parsed('Uploads retry.').body.value).toBe('Uploads retry.');
  });

  it('reads an empty frontmatter block as frontmatter with nothing in it', () => {
    for (const content of [
      '---\n---\nBody',
      '---\r\n---\r\nBody',
      '---\n\n---\nBody',
    ]) {
      const file = parsed(content);

      expect(file.body.value).toBe('Body');
      expect(file.repository).toBeNull();
      expect(file.paths).toEqual([]);
    }
  });

  it('lets a decoder that fails for another reason than YAML fail', () => {
    expect(() =>
      MemoryFile.parse({
        content: '---\nrepository: "acme/api"\n---\nUploads retry.\n',
        digest: DIGEST,
        decode: () => {
          throw new TypeError('a decoder bug');
        },
      }),
    ).toThrow(TypeError);
  });

  it('says paths must be strings before it checks any one path', () => {
    expect(
      problemOf(
        '---\nrepository: "acme/api"\npaths:\n  - ".."\n  - 5\n---\nUp.\n',
      ),
    ).toEqual({
      problem: 'paths',
      because: 'lists the paths it is about as strings',
    });
  });

  it('names what is wrong with its frontmatter or memory', () => {
    expect(
      problemOf('---\nrepository: [\n---\nUploads retry.\n', () => ({
        decoded: false,
      })),
    ).toEqual({
      problem: 'frontmatter',
      because: 'starts with frontmatter that is not YAML between --- lines',
    });
    expect(
      problemOf('---\n- x\n---\nUploads retry.\n', () => ({
        decoded: true,
        value: ['acme/api'],
      })),
    ).toEqual({
      problem: 'frontmatter',
      because: 'has frontmatter that maps repository and paths',
    });
    expect(
      problemOf('---\nowner: "me"\nlabel: "x"\n---\nUploads retry.\n'),
    ).toEqual({
      problem: 'frontmatter',
      because:
        'has only repository and paths in its frontmatter, not owner, label',
    });
    expect(problemOf('---\nrepository: 3\n---\nUploads retry.\n')).toEqual({
      problem: 'repository',
      because: 'names its repository as owner/name',
    });
    expect(problemOf('---\nrepository: "acme"\n---\nUploads retry.\n')).toEqual(
      {
        problem: 'repository',
        because: 'names its repository as owner/name, not acme',
      },
    );
    expect(
      problemOf('---\nrepository: "acme/api"\npaths: "src"\n---\nUploads.\n'),
    ).toEqual({
      problem: 'paths',
      because: 'lists the paths it is about as strings',
    });
    expect(
      problemOf('---\nrepository: "acme/api"\npaths:\n  - "../up"\n---\nUp.\n'),
    ).toEqual({
      problem: 'paths',
      because:
        'lists paths of 1 to 500 characters inside its repository, not ../up',
    });
    expect(problemOf('---\npaths:\n  - "src"\n---\nUploads retry.\n')).toEqual({
      problem: 'paths',
      because: 'names the repository its paths are in',
    });
    expect(problemOf('---\nrepository: "acme/api"\n---\n  \n')).toEqual({
      problem: 'body',
      because:
        'says what to remember in 1 to 1,000 characters after its frontmatter',
    });
  });
});
