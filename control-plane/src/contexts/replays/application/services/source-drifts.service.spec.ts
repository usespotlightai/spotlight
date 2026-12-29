import { ConfigFolderTooLargeError } from '@replays/application/errors/config-folder-too-large.error';
import type { ConfigRepositoryPort } from '@replays/application/ports/config-repository.port';
import type {
  StationSourceEdit,
  StationSourceEdited,
} from '@replays/application/ports/station-source-editor.port';
import {
  FakeSuppliers,
  peopleWho,
  STATION_VIEW,
} from '@replays/application/services/replays.fake-spec';
import { SourceDrifts } from '@replays/application/services/source-drifts.service';
import { ConfigPullRequestReason } from '@replays/domain/value-objects/config-pull-request-reason.vo';
import { StationBlock } from '@replays/domain/value-objects/station-block.vo';
import type { LoggerPort } from '@shared-kernel/application/ports/logger.port';
import { beforeEach, describe, expect, it } from 'vitest';

const FILE = 'resource "spotlight_line" "core_delivery" {}\n';

let suppliers: FakeSuppliers;
let file: string | null;
let failing: Error | null;
let folderLimits: (number | undefined)[];
let folderTooLarge: boolean;
let answer: StationSourceEdited;
let edits: StationSourceEdit[];
let warned: string[];

const configs = (): ConfigRepositoryPort => ({
  fileAt: async (_workspace, _repository, path) => {
    if (failing) {
      throw failing;
    }

    return file === null ? null : { path, content: file, commit: 'c1' };
  },
  filesUnder: async (_workspace, _repository, _directory, _commit, limit) => {
    folderLimits.push(limit);

    if (folderTooLarge) {
      throw new ConfigFolderTooLargeError(
        'The repository root holds 600 files, more than the 200 Spotlight reads at once.',
      );
    }

    return [
      { path: 'teams/core/delivery.tf', content: FILE },
      { path: 'teams/core/prompts/build.md', content: 'Build it.\n' },
    ];
  },
  pathsAt: async (_workspace, _repository, commit) => [
    { path: `teams/core/delivery.tf@${commit}`, isLink: false },
  ],
  committed: async () => {},
  opened: async () => ({ url: '', number: 1, hostId: 1, repository: '' }),
  newestFrom: async () => null,
  ownHead: async () => null,
  statusOf: async () => ({ state: 'open', closedAt: null, head: null }),
  closed: async () => null,
  merged: async () => {},
  commented: async () => {},
});

const logger: LoggerPort = {
  debug: () => {},
  info: () => {},
  warn: (_fields, message) => {
    warned.push(message);
  },
  error: () => {},
};

const drifts = (candidate?: StationBlock) =>
  new SourceDrifts(
    suppliers.lines,
    suppliers.configs,
    peopleWho(true),
    configs(),
    {
      raised: async () => {
        throw new Error('unused');
      },
      edited: async (edit) => {
        edits.push(edit);
        return answer;
      },
    },
    { madeFilesAt: async () => ['teams/core/prompts/build-2.md'] },
    logger,
  ).of(STATION_VIEW.lineId, STATION_VIEW.stationId, candidate);

beforeEach(() => {
  suppliers = new FakeSuppliers();
  file = FILE;
  failing = null;
  folderLimits = [];
  folderTooLarge = false;
  answer = {
    ok: true,
    files: [],
    unchecked: [],
    drifted: [],
    cautions: [],
    leftFiles: [],
    movedComments: [],
  };
  edits = [];
  warned = [];
});

describe('SourceDrifts', () => {
  it('runs an edit that changes nothing on the head of the declared source', async () => {
    expect(await drifts()).toEqual({ kind: 'matches' });
    expect(edits).toEqual([
      expect.objectContaining({
        file: { path: 'teams/core/delivery.tf', content: FILE },
        teamKey: 'core',
        lineKey: 'delivery',
        stationKey: 'build',
        configFiles: [
          { path: 'teams/core/prompts/build.md', content: 'Build it.\n' },
        ],
        repositoryPaths: [{ path: 'teams/core/delivery.tf@c1', isLink: false }],
        madeFiles: ['teams/core/prompts/build-2.md'],
      }),
    ]);
    expect(edits[0]?.candidate).toBe(edits[0]?.seed);
    expect(folderLimits).toEqual([200]);
  });

  it('runs the edit of a change that is known already', async () => {
    const candidate = StationBlock.of({ key: 'build', prompt: 'Ship it.\n' });

    await drifts(candidate);

    expect(edits[0]?.candidate).toBe(candidate);
    expect(edits[0]?.seed).not.toBe(candidate);
  });

  it('leaves the source unchecked, reading none of it, and warns that it did not check, when its folder holds more than config', async () => {
    folderTooLarge = true;

    expect(await drifts()).toEqual({ kind: 'unknown' });
    expect(edits).toEqual([]);
    expect(warned).toEqual([
      'Spotlight did not check the declared source of the station for drift, as its folder holds too many files to read, so it searches without checking it',
    ]);
  });

  it('names the fields the file says otherwise than the live config', async () => {
    answer = {
      ok: true,
      files: [],
      unchecked: [],
      cautions: [],
      leftFiles: [],
      movedComments: [],
      drifted: [
        {
          field: 'prompt',
          values: { applied: 'Build it.\n', inFile: 'Build.\n' },
        },
        { field: 'judge', values: null },
      ],
    };

    expect(await drifts()).toEqual({
      kind: 'drifted',
      repository: 'acme/platform',
      path: 'teams/core/delivery.tf',
      fields: ['prompt', 'judge'],
    });
  });

  it('says why a file that cannot take an edit cannot', async () => {
    file = null;

    expect(await drifts()).toEqual({
      kind: 'unwritable',
      repository: 'acme/platform',
      path: 'teams/core/delivery.tf',
      reason:
        'The file teams/core/delivery.tf is not on the default branch of acme/platform.',
    });

    file = FILE;
    answer = {
      ok: false,
      reason: ConfigPullRequestReason.of({
        code: 'block-not-found',
        message: 'The resource has no station block with key "build".',
      }),
    };

    expect(await drifts()).toMatchObject({
      kind: 'unwritable',
      reason: 'The resource has no station block with key "build".',
    });
  });

  it('does not stop a search when it cannot read the source', async () => {
    failing = new Error('GitHub is down');

    expect(await drifts()).toEqual({ kind: 'unknown' });
    expect(warned).toHaveLength(1);
  });
});
