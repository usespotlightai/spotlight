import { PrepareFailures } from '@runs/infrastructure/runners/prepare-failures';
import { describe, expect, it } from 'vitest';

const failures = new PrepareFailures();

describe('PrepareFailures', () => {
  it.each([
    [
      'a 403',
      "The runner couldn't prepare the run. Error: prepare: git fetch in qa-tidepool: exit status 128: remote: Repository 'usespotlightai/qa-tidepool' is disabled.\nremote: Please ask the owner to check their account.\nfatal: unable to access 'http://127.0.0.1:40047/run_1/qa-tidepool/': The requested URL returned error: 403",
    ],
    [
      'a 429',
      "The runner couldn't prepare the run. Error: prepare: git clone qa-tidepool: exit status 128: fatal: unable to access 'http://127.0.0.1:1/run_1/qa-tidepool/': The requested URL returned error: 429",
    ],
    [
      'a 502',
      "The runner couldn't prepare the run. Error: prepare: git fetch in api: exit status 128: fatal: unable to access 'http://127.0.0.1:1/run_1/api/': The requested URL returned error: 502",
    ],
    [
      'a network error',
      "The runner couldn't prepare the run. Error: prepare: git fetch in api: exit status 128: error: RPC failed; curl 56 Recv failure: Connection reset by peer\nfatal: early EOF",
    ],
    [
      'a clone the host’s mirror left incomplete',
      "The runner couldn't prepare the run. Error: prepare: git clone qa-tidepool: exit status 128: fatal: unable to parse commit 35921c3ca15c9f842f2c7ef6ae792379390cee82\nwarning: Clone succeeded, but checkout failed.\nYou can inspect what was checked out with 'git status'\nand retry with 'git restore --source=HEAD :/'",
    ],
    [
      'a fetch the remote sent short',
      "The runner couldn't prepare the run. Error: prepare: git fetch in api: exit status 128: error: remote did not send all necessary objects",
    ],
    [
      'a checkout missing a blob',
      "The runner couldn't prepare the run. Error: prepare: git clone api: exit status 128: error: unable to read sha1 file of README.md (587be6b4c3f93f93c489c0111bba5596147a26cb)\nwarning: Clone succeeded, but checkout failed.",
    ],
    [
      'a clone missing a tree',
      "The runner couldn't prepare the run. Error: prepare: git clone api: exit status 128: error: unable to read tree 4b825dc642cb6eb9a060e54bf8d69288fbee4904\nfatal: missing tree object 4b825dc642cb6eb9a060e54bf8d69288fbee4904",
    ],
  ])('reads %s on a fetch as passing (R11-P3-1, R11-P3-63)', (_, message) => {
    expect(failures.showsAPassingFetchFailure(message)).toBe(true);
  });

  it.each([
    [
      'a repository that is not there',
      "The runner couldn't prepare the run. Error: prepare: git clone qa-tidepool: exit status 128: fatal: repository 'http://127.0.0.1:39497/run_1/qa-tidepool/' not found",
    ],
    [
      'a checkout git does not trust',
      "The runner couldn't prepare the run. Error: prepare: git fetch in qa-tidepool: exit status 128: fatal: detected dubious ownership in repository at '/workspace/qa-tidepool/.git'",
    ],
    [
      'a checkout whose smudge filter failed',
      "The runner couldn't prepare the run. Error: prepare: git clone api: exit status 128: fatal: assets/logo.png: smudge filter lfs failed\nwarning: Clone succeeded, but checkout failed.",
    ],
    [
      'a commit git cannot parse outside a fetch',
      "The runner couldn't prepare the run. Error: prepare: setup script: git log: fatal: unable to parse commit 35921c3",
    ],
    [
      'a 503 outside a fetch',
      "The runner couldn't prepare the run. Error: prepare: setup script: npm ci: HTTP 503",
    ],
  ])('reads %s as the run’s setup', (_, message) => {
    expect(failures.showsAPassingFetchFailure(message)).toBe(false);
  });
});
