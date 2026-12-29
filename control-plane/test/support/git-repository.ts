import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

const NEUTRAL = {
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_SYSTEM: '/dev/null',
  GIT_AUTHOR_NAME: 'Spotlight',
  GIT_AUTHOR_EMAIL: 'noreply@example.com',
  GIT_COMMITTER_NAME: 'Spotlight',
  GIT_COMMITTER_EMAIL: 'noreply@example.com',
};

export const git = (dir: string, args: string[], input = ''): Promise<string> =>
  new Promise((resolve, reject) => {
    const child = execFile(
      'git',
      ['-C', dir, ...args],
      {
        encoding: 'utf8',
        maxBuffer: 1 << 28,
        env: { PATH: process.env.PATH, ...NEUTRAL },
      },
      (error, stdout, stderr) => {
        if (error) {
          reject(new Error(`git ${args[0]}: ${stderr}`));
        } else {
          resolve(stdout);
        }
      },
    );
    child.stdin?.on('error', () => undefined);
    child.stdin?.end(input);
  });

export type Files = Readonly<Record<string, string>>;

export interface GitChange {
  readonly base: string;
  readonly diff: string;
  readonly tree: string;
}

export interface GitRepository {
  /** The change that turns the base commit into exactly these files, as a runner hands it over. */
  changedTo(files: Files): Promise<GitChange>;
  /** The tree a check works on: the base commit with this patch. */
  treeWith(patch: string): Promise<string>;
  /** The files a tree holds, with their text. */
  filesOf(tree: string): Promise<Files>;
  remove(): Promise<void>;
}

export const gitRepository = async (base: Files): Promise<GitRepository> => {
  const dir = await mkdtemp(join(tmpdir(), 'stack-flow-'));
  let last: Promise<unknown> = Promise.resolve();

  const alone = <T>(work: () => Promise<T>): Promise<T> => {
    const next = last.then(work, work);
    last = next.catch(() => undefined);
    return next;
  };

  const written = async (files: Files): Promise<void> => {
    for (const [path, text] of Object.entries(files)) {
      await mkdir(dirname(join(dir, path)), { recursive: true });
      await writeFile(join(dir, path), text);
    }
  };

  const staged = async (): Promise<string> => {
    await git(dir, ['add', '--all']);
    return (await git(dir, ['write-tree'])).trim();
  };

  await git(dir, ['init', '--quiet']);
  await written(base);
  await staged();
  await git(dir, ['commit', '--quiet', '--message', 'base']);

  const commit = (await git(dir, ['rev-parse', 'HEAD'])).trim();
  const atBase = async (): Promise<void> => {
    await git(dir, ['reset', '--quiet', '--hard', commit]);
    await git(dir, ['clean', '-ffdqx']);
  };

  return {
    changedTo: (files) =>
      alone(async () => {
        await atBase();
        await git(dir, ['rm', '-r', '--quiet', '.']);
        await written(files);
        const tree = await staged();
        const diff = await git(dir, [
          'diff',
          '--cached',
          '-M',
          '--unified=25',
          '--binary',
          commit,
        ]);

        return { base: commit, diff, tree };
      }),
    treeWith: (patch) =>
      alone(async () => {
        await atBase();
        await git(dir, ['apply', '--whitespace=nowarn', '-'], patch);
        return staged();
      }),
    filesOf: (tree) =>
      alone(async () => {
        const paths = (await git(dir, ['ls-tree', '-r', '--name-only', tree]))
          .split('\n')
          .filter((path) => path !== '');
        const texts = await Promise.all(
          paths.map((path) => git(dir, ['show', `${tree}:${path}`])),
        );

        return Object.fromEntries(
          paths.map((path, at) => [path, texts[at] ?? '']),
        );
      }),
    remove: () => rm(dir, { recursive: true, force: true }),
  };
};
