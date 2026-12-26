import { createHash } from 'node:crypto';

import { MemoryRetirement } from '@memory/domain/aggregates/memory-retirement.aggregate';
import { MemorySet } from '@memory/domain/aggregates/memory-set.aggregate';
import { MemoryAlreadyForgottenError } from '@memory/domain/exceptions/memory-already-forgotten.error';
import { MemoryFolderNotWritableError } from '@memory/domain/exceptions/memory-folder-not-writable.error';
import { MemoryKeptByTeamError } from '@memory/domain/exceptions/memory-kept-by-team.error';
import { MemoryRetirementAlreadyWaitingError } from '@memory/domain/exceptions/memory-retirement-already-waiting.error';
import { MemoryBody } from '@memory/domain/value-objects/memory-body';
import { MemoryFile } from '@memory/domain/value-objects/memory-file.vo';
import { MemoryName } from '@memory/domain/value-objects/memory-name.vo';
import { MemoryRetirementId } from '@memory/domain/value-objects/memory-retirement-id.vo';
import { MemoryRevisionId } from '@memory/domain/value-objects/memory-revision-id.vo';
import { MemorySetId } from '@memory/domain/value-objects/memory-set-id.vo';
import { MemorySetSource } from '@memory/domain/value-objects/memory-set-source.vo';
import { InconsistentStateError } from '@shared-kernel/domain/exceptions/inconsistent-state.error';
import { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const WORKSPACE = WorkspaceId.of('workspace_1');
const BY = ChangeActor.spotlight(WORKSPACE);
const AT = new Date('2026-12-10T09:00:00Z');
const REVISION = MemoryRevisionId.of('revision_1');
const URL = PullRequestUrl.of('https://github.com/acme/handbook/pull/4');
const PULL_REQUEST = { number: 4, url: URL };

const setOf = (
  writable: boolean,
  path = 'memory',
  revision = REVISION,
  repository = 'acme/handbook',
) =>
  MemorySet.create({
    id: MemorySetId.of('set_1'),
    workspaceId: WORKSPACE,
    teamId: TeamId.of('team_1'),
    keys: { line: null, station: null },
    source: MemorySetSource.of({ repository, path }),
    writable,
    files: [
      {
        name: MemoryName.of('queues'),
        file: MemoryFile.of({
          content: 'Queues drain.\n',
          digest: createHash('sha256').update('Queues drain.\n').digest('hex'),
          body: MemoryBody.of('Queues drain.'),
          repository: null,
          paths: [],
        }),
      },
    ],
    lines: [],
    revisions: () => revision,
    at: AT,
    by: BY,
  });

const proposed = () =>
  MemoryRetirement.propose({
    id: MemoryRetirementId.of('retirement_1'),
    set: setOf(true),
    revisionId: REVISION,
    reason: '  It kept not helping.  ',
    at: AT,
    latest: null,
  });

describe('retiring a memory', () => {
  it('waits to open a pull request that deletes the file of the memory, for the reason given', () => {
    const retirement = proposed();

    expect(retirement.stage.kind).toBe('proposed');
    expect(retirement.hasPendingJob).toBe(true);
    expect(retirement.path).toBe('memory/queues.md');
    expect(retirement.reason).toBe('It kept not helping.');
  });

  it('is proposed only for a memory that stands, in a folder Spotlight can write to', () => {
    expect(() =>
      MemoryRetirement.propose({
        id: MemoryRetirementId.of('retirement_1'),
        set: setOf(false),
        revisionId: REVISION,
        reason: 'It kept not helping.',
        at: AT,
        latest: null,
      }),
    ).toThrow(MemoryFolderNotWritableError);
    expect(() =>
      MemoryRetirement.propose({
        id: MemoryRetirementId.of('retirement_1'),
        set: setOf(true),
        revisionId: MemoryRevisionId.of('revision_gone'),
        reason: 'It kept not helping.',
        at: AT,
        latest: null,
      }),
    ).toThrow('while its file stands');
  });

  it('merges or closes with its own pull request, and ignores any other', () => {
    const opened = proposed().opened(PULL_REQUEST);

    expect(opened.hasPendingJob).toBe(false);
    expect(
      opened.pullRequestSettled({
        url: PullRequestUrl.of('https://github.com/acme/handbook/pull/5'),
        merged: true,
        at: AT,
      }),
    ).toBe(opened);
    expect(
      opened.pullRequestSettled({ url: URL, merged: true, at: AT }).stage.kind,
    ).toBe('merged');
    expect(
      opened.pullRequestSettled({ url: URL, merged: false, at: AT }).stage,
    ).toEqual({ kind: 'closed', pullRequest: PULL_REQUEST, at: AT });
  });

  it('merges once an apply removed its file, even before the merge is heard', () => {
    const opened = proposed().opened(PULL_REQUEST);

    expect(opened.gone(setOf(true).delete(AT, BY), AT).stage.kind).toBe(
      'merged',
    );
    expect(opened.gone(null, AT).stage.kind).toBe('merged');
    expect(opened.gone(setOf(true), AT)).toBe(opened);
    expect(proposed().gone(null, AT).stage.kind).toBe('proposed');
  });

  it('closes with no pull request once its opening keeps failing', () => {
    expect(proposed().deadLetter(AT).stage).toEqual({
      kind: 'closed',
      pullRequest: null,
      at: AT,
    });
  });

  it('is refused while another waits, once one forgot the memory, and for 90 days after the team closed its pull request', () => {
    const again = (latest: MemoryRetirement, at = AT) =>
      MemoryRetirement.propose({
        id: MemoryRetirementId.of('retirement_2'),
        set: setOf(true),
        revisionId: REVISION,
        reason: 'It kept not helping.',
        at,
        latest,
      });
    const kept = proposed()
      .opened(PULL_REQUEST)
      .pullRequestSettled({ url: URL, merged: false, at: AT });
    const held = new Date(AT.getTime() + 90 * 24 * 60 * 60 * 1000);

    expect(() => again(proposed())).toThrow(
      MemoryRetirementAlreadyWaitingError,
    );
    expect(() => again(proposed().opened(PULL_REQUEST))).toThrow(
      MemoryRetirementAlreadyWaitingError,
    );
    expect(() =>
      again(
        proposed()
          .opened(PULL_REQUEST)
          .pullRequestSettled({ url: URL, merged: true, at: AT }),
      ),
    ).toThrow(MemoryAlreadyForgottenError);
    expect(kept.standing).toEqual({
      kind: 'kept',
      pullRequest: URL,
      at: AT,
      heldUntil: held,
    });
    expect(() => again(kept, new Date(held.getTime() - 1))).toThrow(
      MemoryKeptByTeamError,
    );
    expect(again(kept, held).stage.kind).toBe('proposed');
    expect(again(proposed().deadLetter(AT)).stage.kind).toBe('proposed');
  });

  it('does not open twice, nor settle once settled', () => {
    const merged = proposed()
      .opened(PULL_REQUEST)
      .pullRequestSettled({ url: URL, merged: true, at: AT });

    expect(() => merged.opened(PULL_REQUEST)).toThrow(InconsistentStateError);
    expect(() => merged.closed(AT)).toThrow(InconsistentStateError);
  });

  it('finds its memory only as it was found, in the same folder, while Spotlight may write there', () => {
    expect(proposed().foundIn(setOf(true))?.file.content).toBe(
      'Queues drain.\n',
    );
    expect(proposed().foundIn(setOf(false))).toBeNull();
    expect(proposed().foundIn(setOf(true, 'moved'))).toBeNull();
    expect(
      proposed().foundIn(
        setOf(true, 'memory', MemoryRevisionId.of('revision_2')),
      ),
    ).toBeNull();
    expect(
      proposed().foundIn(setOf(true, 'memory', REVISION, 'acme/runbooks')),
    ).toBeNull();
    expect(proposed().foundIn(null)).toBeNull();
  });
});
