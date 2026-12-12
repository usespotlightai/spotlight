import { createHash } from 'node:crypto';

import { MemoryProposalSet } from '@memory/domain/aggregates/memory-proposal-set.aggregate';
import { MemorySet } from '@memory/domain/aggregates/memory-set.aggregate';
import { MemoryProposal } from '@memory/domain/entities/memory-proposal.entity';
import {
  draftedName,
  draftsOf,
  placementsOf,
  targetOf,
} from '@memory/domain/services/memory-drafting';
import { MemoryBody } from '@memory/domain/value-objects/memory-body';
import { MemoryFile } from '@memory/domain/value-objects/memory-file.vo';
import { MemoryKey } from '@memory/domain/value-objects/memory-key.vo';
import { MemoryName } from '@memory/domain/value-objects/memory-name.vo';
import { MemoryProposalId } from '@memory/domain/value-objects/memory-proposal-id.vo';
import { MemoryProposalSetId } from '@memory/domain/value-objects/memory-proposal-set-id.vo';
import { MemoryProvenance } from '@memory/domain/value-objects/memory-provenance.vo';
import { MemoryRevisionId } from '@memory/domain/value-objects/memory-revision-id.vo';
import { MemoryScope } from '@memory/domain/value-objects/memory-scope.vo';
import { MemorySetId } from '@memory/domain/value-objects/memory-set-id.vo';
import type { LineLayout } from '@memory/domain/value-objects/memory-set-place.vo';
import { MemorySetSource } from '@memory/domain/value-objects/memory-set-source.vo';
import { firstOf } from '@shared-kernel/domain/item-at';
import { ChangeActor } from '@shared-kernel/domain/value-objects/change-actor.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { PullRequestUrl } from '@shared-kernel/domain/value-objects/pull-request-url.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

const WORKSPACE = WorkspaceId.of('workspace_1');
const TEAM = TeamId.of('team_1');
const LINE = LineId.of('line_1');
const STATION = StationId.of('station_1');
const AT = new Date('2026-12-01T09:00:00.000Z');
const LINES: readonly LineLayout[] = [
  {
    id: LINE,
    key: 'delivery',
    stations: [{ id: STATION, key: 'implementation' }],
  },
];

let revision = 0;

const setAt = (
  id: string,
  keys: { line: string | null; station: string | null },
  source: { repository: string; path: string } | null,
  files: Record<string, string> = {},
): MemorySet =>
  MemorySet.create({
    id: MemorySetId.of(id),
    workspaceId: WORKSPACE,
    teamId: TEAM,
    keys,
    source: source && MemorySetSource.of(source),
    files: Object.entries(files).map(([name, text]) => ({
      name: MemoryName.of(name),
      file: MemoryFile.of({
        content: text,
        digest: createHash('sha256').update(text).digest('hex'),
        body: MemoryBody.of(text),
        repository: null,
        paths: [],
      }),
    })),
    writable: source !== null,
    lines: LINES,
    revisions: () => {
      revision += 1;
      return MemoryRevisionId.of(`revision_${revision}`);
    },
    at: AT,
    by: ChangeActor.spotlight(WORKSPACE),
  });

const provenance = (run = 'run_1') =>
  MemoryProvenance.of({
    taskId: TaskId.of('task_12345678'),
    runId: RunId.of(run),
    steps: [3],
    notes: [],
  });

const remembering = (
  id: string,
  body: string,
  scope: { lineId?: LineId; stationId?: StationId } = {},
): MemoryProposal =>
  MemoryProposal.remembering({
    id: MemoryProposalId.of(id),
    body: MemoryBody.of(body),
    scope: MemoryScope.of({ teamId: TEAM, ...scope }),
    provenance: provenance(),
    recordedAt: AT,
  });

const forgetting = (id: string, key: string): MemoryProposal =>
  MemoryProposal.forgetting({
    id: MemoryProposalId.of(id),
    forgotten: {
      key: MemoryKey.parse(key),
      body: MemoryBody.of('Queues drain oldest first.'),
      scope: MemoryScope.of({ teamId: TEAM, lineId: LINE }),
    },
    reason: 'The queue was removed.',
    provenance: provenance(),
    recordedAt: AT,
  });

const PATH = fc.stringMatching(/^[a-z]{1,8}(\/[a-z]{1,8}){0,2}$/);
const BODY = fc.stringMatching(/^[A-Za-z][A-Za-z .]{0,60}[a-z]$/);

describe('drafting memory files', () => {
  it('writes only markdown inside the folder of a writable set, never Terraform', () => {
    fc.assert(
      fc.property(
        PATH,
        PATH,
        fc.array(BODY, { minLength: 1, maxLength: 6 }),
        (team, line, bodies) => {
          const sets = [
            setAt(
              'set_team',
              { line: null, station: null },
              { repository: 'acme/handbook', path: team },
            ),
            setAt(
              'set_line',
              { line: 'delivery', station: null },
              { repository: 'acme/api', path: line },
            ),
            setAt(
              'set_station',
              { line: 'delivery', station: 'implementation' },
              null,
            ),
          ];
          const proposals = bodies.map((body, at) =>
            remembering(
              `proposal_${at}`,
              body,
              at % 2 === 0 ? { lineId: LINE } : {},
            ),
          );

          for (const draft of draftsOf(placementsOf(proposals, sets, []))) {
            for (const file of draft.files) {
              const folder = file.set.source?.path ?? '';

              expect(file.set.writable).toBe(true);
              expect(file.set.source?.repository.equals(draft.repository)).toBe(
                true,
              );
              expect(file.path.startsWith(`${folder}/`)).toBe(true);
              expect(file.path.slice(folder.length + 1)).toMatch(
                /^[a-z0-9][a-z0-9_-]*\.md$/,
              );
              expect(file.path.endsWith('.tf')).toBe(false);
            }
          }
        },
      ),
    );
  });

  it('writes to the most specific writable set of the proposal’s place, falling back to a wider one', () => {
    const team = setAt(
      'set_team',
      { line: null, station: null },
      { repository: 'acme/handbook', path: 'memory' },
    );
    const line = setAt(
      'set_line',
      { line: 'delivery', station: null },
      { repository: 'acme/handbook', path: 'memory/delivery' },
    );
    const unwritable = setAt(
      'set_station',
      { line: 'delivery', station: 'implementation' },
      null,
    );
    const atStation = remembering('proposal_1', 'Retry uploads.', {
      lineId: LINE,
      stationId: STATION,
    });

    expect(targetOf(atStation, [team, line, unwritable])?.id.value).toBe(
      'set_line',
    );
    expect(targetOf(atStation, [team, unwritable])?.id.value).toBe('set_team');
    expect(
      targetOf(remembering('proposal_2', 'Retry uploads.'), [line]),
    ).toBeNull();
  });

  it('names a file after the first words of the memory, apart from every name already taken', () => {
    expect(
      draftedName('Uploads retry in the request, not from a queue.', new Set())
        .value,
    ).toBe('uploads-retry-in-the-request-not-from-a');
    expect(
      draftedName('Uploads retry.', new Set(['uploads-retry'])).value,
    ).toBe('uploads-retry-2');
    expect(draftedName('!!!', new Set()).value).toBe('memory');
  });

  it('names a new file apart from a name another task’s open pull request adds to the same set', () => {
    const line = setAt(
      'set_line',
      { line: 'delivery', station: null },
      { repository: 'acme/handbook', path: 'memory/delivery' },
      {},
    );
    const draft = firstOf(
      draftsOf(
        placementsOf(
          [
            MemoryProposal.remembering({
              id: MemoryProposalId.of('proposal_1'),
              body: MemoryBody.of('Uploads retry.'),
              scope: MemoryScope.of({ teamId: TEAM, lineId: LINE }),
              provenance: MemoryProvenance.of({
                taskId: TaskId.of('task_1'),
                runId: RunId.of('run_1'),
                steps: [1],
                notes: [],
              }),
              recordedAt: AT,
            }),
          ],
          [line],
          [{ setId: line.id, name: MemoryName.of('uploads-retry') }],
        ),
      ),
    );

    expect(draft?.files.map((each) => each.path)).toEqual([
      'memory/delivery/uploads-retry-2.md',
    ]);
  });

  it('places a proposal with no writable set nowhere, and names twins of one batch apart', () => {
    const line = setAt(
      'set_line',
      { line: 'delivery', station: null },
      { repository: 'acme/handbook', path: 'memory/delivery' },
    );
    const unwritable = setAt(
      'set_station',
      { line: 'delivery', station: 'implementation' },
      null,
    );
    const placements = placementsOf(
      [
        remembering('proposal_1', 'Uploads retry.', { lineId: LINE }),
        remembering('proposal_2', 'Uploads retry.', { lineId: LINE }),
        forgetting('proposal_3', 'delivery/implementation/queues'),
      ],
      [line, unwritable],
      [],
    );

    expect(
      placements.map((each) =>
        each.kind === 'writable' ? each.name.value : each.kind,
      ),
    ).toEqual(['uploads-retry', 'uploads-retry-2', 'unwritable']);
  });

  it('deletes the file of a memory it forgets, in the set that holds it', () => {
    const line = setAt(
      'set_line',
      { line: 'delivery', station: null },
      { repository: 'acme/handbook', path: 'memory/delivery' },
      {
        queues: 'Queues drain oldest first.',
      },
    );
    const draft = firstOf(
      draftsOf(
        placementsOf([forgetting('proposal_1', 'delivery/queues')], [line], []),
      ),
    );

    expect(draft?.files).toEqual([
      expect.objectContaining({
        path: 'memory/delivery/queues.md',
        deletes: true,
      }),
    ]);
  });
});

describe('a task’s memory proposal set', () => {
  const opened = () => {
    const set = MemoryProposalSet.create({
      id: MemoryProposalSetId.of('proposals_1'),
      taskId: TaskId.of('task_12345678'),
      workspaceId: WORKSPACE,
    })
      .remember(remembering('proposal_1', 'Retry uploads.'))
      .accept({
        runId: RunId.of('run_1'),
        id: MemoryProposalId.of('proposal_1'),
        by: UserId.of('user_1'),
        at: AT,
      });
    const url = PullRequestUrl.of('https://github.com/acme/handbook/pull/7');

    return {
      url,
      set: set.drafted({
        opened: [
          {
            pullRequest: {
              repository: Repository.of('acme/handbook'),
              branch: 'spotlight/memory-task_123',
              number: 7,
              url,
            },
            written: [
              {
                proposal: MemoryProposalId.of('proposal_1'),
                setId: MemorySetId.of('set_team'),
                name: MemoryName.of('retry-uploads'),
              },
            ],
          },
        ],
        found: [],
        held: [],
        emptied: [],
        unwritable: [],
        failed: [],
        at: new Date('2026-12-10T09:00:00Z'),
      }),
    };
  };

  it('waits to be drafted once something remembered is accepted, and stops waiting once drafted', () => {
    const fresh = MemoryProposalSet.create({
      id: MemoryProposalSetId.of('proposals_1'),
      taskId: TaskId.of('task_12345678'),
      workspaceId: WORKSPACE,
    });
    const remembered = fresh.remember(
      remembering('proposal_1', 'Retry uploads.'),
    );

    expect(fresh.hasPendingJob).toBe(false);
    expect(remembered.hasPendingJob).toBe(false);
    expect(
      remembered.accept({
        runId: RunId.of('run_1'),
        id: MemoryProposalId.of('proposal_1'),
        by: UserId.of('user_1'),
        at: AT,
      }).hasPendingJob,
    ).toBe(true);
    expect(opened().set.hasPendingJob).toBe(false);
    expect(opened().set.proposals[0]?.state).toBe('opened');
  });

  it('merges what an apply brought in under the name it was written to', () => {
    const { set } = opened();
    const applied = set.applied({
      setId: MemorySetId.of('set_team'),
      stood: [MemoryName.of('retry-uploads')],
      gone: [],
      at: AT,
    });

    expect(applied.proposals[0]?.state).toBe('merged');
    expect(
      set.applied({
        setId: MemorySetId.of('set_other'),
        stood: [MemoryName.of('retry-uploads')],
        gone: [],
        at: AT,
      }).proposals[0]?.state,
    ).toBe('opened');
  });

  it('settles what a pull request held when it merges or closes', () => {
    const { set, url } = opened();

    expect(
      set.pullRequestSettled({ url, merged: true, at: AT }).proposals[0]?.state,
    ).toBe('merged');
    expect(
      set.pullRequestSettled({ url, merged: false, at: AT }).proposals[0]
        ?.state,
    ).toBe('closed');
  });

  it('closes a rejected proposal and drafts its pull request again', () => {
    const { set } = opened();
    const rejected = set.reject({
      runId: RunId.of('run_1'),
      id: MemoryProposalId.of('proposal_1'),
      by: UserId.of('user_1'),
      at: AT,
    });

    expect(rejected.proposals[0]?.state).toBe('closed');
    expect(rejected.hasPendingJob).toBe(true);
  });
});
