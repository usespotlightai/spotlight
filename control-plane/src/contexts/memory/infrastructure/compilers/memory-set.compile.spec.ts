import { MemoryBody } from '@memory/domain/value-objects/memory-body';
import { MemoryFile } from '@memory/domain/value-objects/memory-file.vo';
import { MemoryScope } from '@memory/domain/value-objects/memory-scope.vo';
import { MemorySetCompiler } from '@memory/infrastructure/compilers/memory-set.compile';
import { Sha256ContentHash } from '@platform/hashing/sha256-content-hash';
import { firstOf } from '@shared-kernel/domain/item-at';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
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

describe('compiling memory files', () => {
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
