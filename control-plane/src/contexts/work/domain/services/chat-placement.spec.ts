import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { LineKey } from '@shared-kernel/domain/value-objects/line-key.vo';
import { LineName } from '@shared-kernel/domain/value-objects/line-name.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { RunnerImage } from '@shared-kernel/domain/value-objects/runner-image.vo';
import { RunnerOffer } from '@shared-kernel/domain/value-objects/runner-offer.vo';
import { RunnerPlacement } from '@shared-kernel/domain/value-objects/runner-placement.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { StationKey } from '@shared-kernel/domain/value-objects/station-key.vo';
import { StationName } from '@shared-kernel/domain/value-objects/station-name.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkingCopyStoreName } from '@shared-kernel/domain/value-objects/working-copy-names.vo';
import { WorkingCopyRequirement } from '@shared-kernel/domain/value-objects/working-copy-requirement.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import {
  chatPlacement,
  chatPlacementConflict,
  chatSetupOf,
  linesPlacingChat,
} from '@work/domain/services/chat-placement';
import {
  lineMapOf,
  type RepositorySpec,
  repositoryOf,
  stationOf,
} from '@work/domain/value-objects/line-map.fake-spec';
import { describe, expect, it } from 'vitest';

const API = Repository.of('acme/api');
const WEB = Repository.of('acme/web');
const DOCS = Repository.of('acme/docs');

const line = (
  key: string,
  repositories: readonly (Repository | RepositorySpec)[],
  runners: string[],
  store: string | null = null,
) =>
  lineMapOf({
    id: LineId.of(key),
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TeamId.of('team_1'),
    key: LineKey.of(key),
    name: LineName.of(key),
    repositories: repositories.map((each) =>
      'setup' in each ? each : repositoryOf(each),
    ),
    placement: RunnerPlacement.of(runners).keeping(
      WorkingCopyRequirement.keptIn(
        store === null ? null : WorkingCopyStoreName.of(store),
      ),
    ),
    stations: [
      stationOf({
        id: StationId.of(`${key}-backlog`),
        key: StationKey.of('backlog'),
        name: StationName.of('Backlog'),
        position: 0,
        color: '#a3a8b0',
        kind: 'backlog',
      }),
      stationOf({
        id: StationId.of(`${key}-completed`),
        key: StationKey.of('completed'),
        name: StationName.of('Completed'),
        position: 1,
        color: '#a3a8b0',
        kind: 'completed',
      }),
    ],
  });

const ON_NO_LINE = WorkingCopyRequirement.spotlight();

const LINES = [
  line('api', [API], ['vpc-internal']),
  line('web', [WEB], ['build-1', 'vpc-internal']),
  line('docs', [DOCS], []),
];

describe('chatPlacement', () => {
  it('places a chat where every line working in one of its repositories would run', () => {
    const placed = chatPlacement([API, WEB], LINES, ON_NO_LINE);

    expect(placed?.matches(RunnerOffer.of(['vpc-internal']))).toBe(true);
    expect(placed?.matches(RunnerOffer.of(['build-1']))).toBe(false);
  });

  it('places a chat in Spotlight’s archives when its repositories are worked only by lines placed anywhere, and where the workspace keeps work on no line when worked by none', () => {
    const inPando = WorkingCopyRequirement.in(
      WorkingCopyStoreName.of('pando-eu'),
    );

    expect(
      chatPlacement([DOCS], LINES, inPando)?.workingCopies.toParts(),
    ).toEqual({ kind: 'spotlight' });

    for (const repositories of [[Repository.of('acme/other')], []]) {
      const placed = chatPlacement(repositories, LINES, inPando);

      expect(placed?.requiredLabels).toEqual([]);
      expect(placed?.image).toBeNull();
      expect(placed?.workingCopies.toParts()).toEqual({
        kind: 'store',
        store: 'pando-eu',
      });
    }
  });

  it('places a chat in the image the lines working in its repositories run in', () => {
    const image = RunnerImage.of('ghcr.io/acme/api:1');
    const placed = chatPlacement(
      [API],
      [line('api', [repositoryOf(API, { image })], ['vpc-internal'])],
      ON_NO_LINE,
    );

    expect(placed?.image?.equals(image)).toBe(true);
    expect(placed?.requiredLabels).toEqual(['vpc-internal']);
  });

  it('places no chat whose repositories are worked in two images', () => {
    const lines = [
      line(
        'api',
        [
          repositoryOf(API, {
            image: RunnerImage.of('ghcr.io/acme/api:1'),
          }),
        ],
        [],
      ),
      line(
        'web',
        [
          repositoryOf(WEB, {
            image: RunnerImage.of('ghcr.io/acme/web:1'),
          }),
        ],
        [],
      ),
    ];

    expect(chatPlacement([API, WEB], lines, ON_NO_LINE)).toBeNull();
    expect(chatPlacement([API], lines, ON_NO_LINE)?.image?.value).toBe(
      'ghcr.io/acme/api:1',
    );
    expect(chatPlacementConflict([API, WEB], lines)).toBe('images');
  });

  it('places no chat whose repositories are worked by lines that keep their working copies in different stores', () => {
    const lines = [
      line('api', [API], [], 'pando-eu'),
      line('web', [WEB], []),
      line('docs', [DOCS], [], 'pando-eu'),
    ];

    expect(chatPlacement([API, WEB], lines, ON_NO_LINE)).toBeNull();
    expect(chatPlacementConflict([API, WEB], lines)).toBe('working-copies');
    expect(
      chatPlacement([API, DOCS], lines, ON_NO_LINE)?.workingCopies.toParts(),
    ).toEqual({
      kind: 'store',
      store: 'pando-eu',
    });
    expect(chatPlacementConflict([API, DOCS], lines)).toBeNull();
  });
});

describe('a chat whose lines run differently', () => {
  const inImage = (repository: Repository, image: string, setup?: string) =>
    repositoryOf(repository, {
      image: RunnerImage.of(image),
      ...(setup === undefined ? {} : { setup }),
    });

  it('runs like the oldest line that works in its repository', () => {
    const lines = [
      line('delivery', [inImage(API, 'node:22')], ['vpc-internal']),
      line('trial', [inImage(API, 'node:24')], ['build-1'], 'pando-eu'),
    ];
    const placed = chatPlacement([API], lines, ON_NO_LINE);

    expect(chatPlacementConflict([API], lines)).toBeNull();
    expect(placed?.image?.value).toBe('node:22');
    expect(placed?.requiredLabels).toEqual(['vpc-internal']);
    expect(placed?.workingCopies.toParts()).toEqual({ kind: 'spotlight' });
  });

  it('keeps its working copy in the store of the oldest line when only the stores differ', () => {
    const lines = [
      line('delivery', [API], [], 'pando-eu'),
      line('trial', [API], []),
    ];

    expect(chatPlacementConflict([API], lines)).toBeNull();
    expect(
      chatPlacement([API], lines, ON_NO_LINE)?.workingCopies.toParts(),
    ).toEqual({ kind: 'store', store: 'pando-eu' });
  });

  it('passes over an older line that does not work in every repository of the chat', () => {
    const lines = [
      line('api', [inImage(API, 'node:22')], []),
      line('both', [inImage(API, 'node:24'), inImage(WEB, 'node:24')], []),
    ];

    expect(chatPlacement([API, WEB], lines, ON_NO_LINE)?.image?.value).toBe(
      'node:24',
    );
    expect(chatPlacement([API], lines, ON_NO_LINE)?.image?.value).toBe(
      'node:22',
    );
  });

  it('runs in the default image when the oldest line names none and newer ones differ', () => {
    const lines = [
      line('delivery', [API], []),
      line('trial', [inImage(API, 'node:22')], []),
      line('other', [inImage(API, 'node:24')], []),
    ];

    expect(chatPlacementConflict([API], lines)).toBeNull();
    expect(chatPlacement([API], lines, ON_NO_LINE)?.image).toBeNull();
  });

  it('makes its checkout ready as the line it runs like, not as one in another image', () => {
    const lines = [
      line('delivery', [inImage(API, 'node:22')], []),
      line('trial', [inImage(API, 'python:3', 'uv sync')], []),
    ];

    expect(chatSetupOf(API, linesPlacingChat([API], lines))).toBeNull();
  });
});

describe('chatSetupOf', () => {
  it('makes a chat’s checkout ready as a line working that repository says', () => {
    const lines = [
      line('web', [WEB], []),
      line('api', [repositoryOf(API, { setup: 'npm ci' })], []),
    ];

    expect(chatSetupOf(API, lines)).toBe('npm ci');
    expect(chatSetupOf(WEB, lines)).toBeNull();
    expect(chatSetupOf(DOCS, lines)).toBeNull();
  });
});
