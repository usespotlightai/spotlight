import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

import { nonEmpty } from '@shared-kernel/domain/non-empty';

import type { DevStack } from './dev-stack';

const DATA_PLANE = resolve(__dirname, '../../../../data-plane');

/** Where a semi-live run keeps its working copies, the built CLI and its report. */
export interface Scratch {
  readonly root: string;
  readonly home: string;
  readonly bin: string;
  readonly claudeConfig: string;
}

// A session's home is an empty folder of the run's own: the stored runs it reads are untrusted, and this machine's home
// holds keys and the dev stack's .env.
export const scratchOf = (root: string): Scratch => {
  const bin = join(root, 'bin');
  const home = join(root, 'home');
  const claudeConfig = join(root, 'claude-config');

  mkdirSync(bin, { recursive: true });
  mkdirSync(home, { recursive: true });
  mkdirSync(claudeConfig, { recursive: true });

  return { root, home, bin, claudeConfig };
};

/** The `spotlight` CLI a runner puts in its sandbox, built from this checkout's data plane. */
export const builtCli = (scratch: Scratch): void => {
  execFileSync(
    'go',
    ['build', '-o', join(scratch.bin, 'spotlight'), './cmd/spotlight'],
    { cwd: DATA_PLANE, stdio: 'inherit' },
  );
};

/**
 * A working copy for one session: a clone of the team's repository where one is named, as a runner checks out the
 * station's repository, and an empty folder otherwise. Files are written under it, such as the evidence of a judge.
 */
export const workingCopy = (
  scratch: Scratch,
  name: string,
  repository: string | null,
  files: Readonly<Record<string, string>> = {},
): string => {
  const parent = mkdtempSync(join(scratch.root, `${name}-`));
  const at = join(parent, 'workspace');

  if (nonEmpty(repository)) {
    execFileSync('git', ['clone', '--quiet', '--shared', repository, at]);
  } else {
    mkdirSync(at);
  }

  for (const [path, content] of Object.entries(files)) {
    const file = join(at, path);

    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, content);
  }

  return at;
};

/** A session's environment: only what a sandbox would give it, with the CLI on its path and this machine's agent API. */
export const sessionEnv = (
  scratch: Scratch,
  stack: DevStack,
  api: { readonly url: string; readonly token: string },
): Readonly<Record<string, string>> => ({
  PATH: `${scratch.bin}:/usr/bin:/bin:/usr/sbin:/sbin`,
  HOME: scratch.home,
  LANG: 'en_US.UTF-8',
  TMPDIR: scratch.root,
  CLAUDE_CONFIG_DIR: scratch.claudeConfig,
  CLAUDE_CODE_OAUTH_TOKEN: stack.oauthToken,
  SPOTLIGHT_AGENT_API_URL: api.url,
  SPOTLIGHT_AGENT_API_TOKEN: api.token,
});
