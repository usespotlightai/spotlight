import { HarnessId } from '@shared-kernel/domain/value-objects/harness-id.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { LineKey } from '@shared-kernel/domain/value-objects/line-key.vo';
import { LineName } from '@shared-kernel/domain/value-objects/line-name.vo';
import { ProfileKey } from '@shared-kernel/domain/value-objects/profile-key.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import { SecretName } from '@shared-kernel/domain/value-objects/secret-name.vo';
import { SkillKey } from '@shared-kernel/domain/value-objects/skill-key.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { StationKey } from '@shared-kernel/domain/value-objects/station-key.vo';
import { StationName } from '@shared-kernel/domain/value-objects/station-name.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { Tool } from '@shared-kernel/domain/value-objects/tool.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { handoverOf, orderAt } from '@work/domain/services/run-order';
import type { TaskCheckout } from '@work/domain/services/task-checkouts';
import type { BoundSecret } from '@work/domain/value-objects/bound-secret';
import { HarnessCatalogue } from '@work/domain/value-objects/harness-catalogue.vo';
import {
  lineMapOf,
  stationOf,
} from '@work/domain/value-objects/line-map.fake-spec';
import type { LineMap } from '@work/domain/value-objects/line-map.vo';
import { LineSource } from '@work/domain/value-objects/line-source.vo';
import type { ReadyProfile } from '@work/domain/value-objects/ready-profile';
import { Resume } from '@work/domain/value-objects/resume.vo';
import { describe, expect, it } from 'vitest';

const TRIAGE = StationId.of('station_1');

const LINE_PARTS = {
  id: LineId.of('line_1'),
  workspaceId: WorkspaceId.of('ws_1'),
  teamId: TeamId.of('team_1'),
  key: LineKey.of('delivery'),
  name: LineName.of('Delivery'),
  stations: [
    stationOf({
      id: StationId.of('station_0'),
      key: StationKey.of('backlog'),
      name: StationName.of('Backlog'),
      position: 0,
      color: '#a3a8b0',
      kind: 'backlog',
    }),
    stationOf({
      id: TRIAGE,
      key: StationKey.of('triage'),
      name: StationName.of('Triage'),
      position: 1,
      color: '#93a1b5',
      harness: HarnessId.of('dev'),
      profile: ProfileKey.of('linear'),
    }),
    stationOf({
      id: StationId.of('station_2'),
      key: StationKey.of('completed'),
      name: StationName.of('Completed'),
      position: 2,
      color: '#a3a8b0',
      kind: 'completed',
    }),
  ],
};

const LINE = lineMapOf(LINE_PARTS);

const known = (
  name: string,
  awaitingValue: boolean,
  hosts: readonly string[] = [],
  allowsSandbox = false,
): BoundSecret => ({
  name: SecretName.of(name),
  bindings: hosts.map((host) => ({
    host,
    location: 'header',
    name: 'authorization',
    sent: `Bearer ${SecretName.of(name).standIn}`,
  })),
  awaitingValue,
  allowsSandbox,
});

const orderWith = (
  boundSecrets: readonly BoundSecret[],
  sandboxEnv: ReadyProfile['sandboxEnv'] = [],
  at: { checkouts?: readonly TaskCheckout[]; needsCheckout?: boolean } = {},
  line: LineMap = LINE,
  connectedToGitHub = true,
) =>
  orderAt({
    at: {
      stationId: TRIAGE,
      resume: Resume.of({}),
      checkouts: at.checkouts ?? [],
      needsCheckout: at.needsCheckout,
    },
    line,
    harnesses: HarnessCatalogue.of([HarnessId.of('dev')]),
    ready: [],
    profiles: [
      {
        key: ProfileKey.of('linear'),
        rules: [],
        mcpServers: [],
        native: {},
        secrets: [SecretName.of('STAGING_VIEWER')],
        sandboxEnv,
        injectedSecrets: [
          SecretName.of('LINEAR_API_KEY'),
          SecretName.of('STAGING_VIEWER'),
        ],
      },
    ],
    boundSecrets,
    connectedToGitHub,
  });

const refusalsWith = (
  boundSecrets: readonly BoundSecret[],
  sandboxEnv: ReadyProfile['sandboxEnv'] = [],
) =>
  orderWith(boundSecrets, sandboxEnv)?.refusals.map((each) =>
    'secret' in each ? `${each.code} ${each.secret.value}` : each.code,
  );

describe('orderAt', () => {
  it('refuses the run where a secret the profile injects has no value', () => {
    expect(refusalsWith([known('LINEAR_API_KEY', true)])).toEqual([
      'secret_awaiting_value LINEAR_API_KEY',
    ]);
  });

  it('refuses the run where a secret the profile puts in the sandbox does not allow it', () => {
    const appKey = [
      {
        variable: 'GITHUB_APP_PRIVATE_KEY',
        secret: SecretName.of('DEV_GITHUB_APP_KEY'),
      },
    ];

    expect(refusalsWith([known('DEV_GITHUB_APP_KEY', false)], appKey)).toEqual([
      'secret_sandbox_not_allowed DEV_GITHUB_APP_KEY',
    ]);
    expect(
      refusalsWith([known('DEV_GITHUB_APP_KEY', false, [], true)], appKey),
    ).toEqual([]);
    expect(refusalsWith([known('DEV_GITHUB_APP_KEY', true)], appKey)).toEqual([
      'secret_sandbox_not_allowed DEV_GITHUB_APP_KEY',
      'secret_awaiting_value DEV_GITHUB_APP_KEY',
    ]);
  });

  describe('a run that needs a checkout', () => {
    const refusalsAt = (
      at: {
        checkouts?: readonly TaskCheckout[];
        needsCheckout?: boolean;
      },
      line: LineMap = LINE,
      connectedToGitHub = true,
    ) =>
      orderWith([], [], at, line, connectedToGitHub)?.refusals.map((each) =>
        each.code === 'line_has_no_repositories'
          ? { line: each.line, source: each.source }
          : each.code === 'workspace_has_no_github'
            ? { code: each.code, repositories: each.repositories }
            : each.code,
      );
    const widgets: TaskCheckout = {
      repository: Repository.of('acme/widgets'),
      branch: null,
      base: null,
      ref: null,
      diffOf: 'worktree',
      setup: null,
    };

    it('refuses the run where the line has no repository to check out, and names the line', () => {
      expect(refusalsAt({ needsCheckout: true })).toEqual([
        { line: LineName.of('Delivery'), source: null },
      ]);
    });

    it('names where the team’s configuration defines the line, where it says', () => {
      const source = LineSource.of({
        repository: Repository.of('acme/infra'),
        path: 'teams/core/delivery.tf',
      });

      expect(
        refusalsAt(
          { needsCheckout: true },
          lineMapOf({ ...LINE_PARTS, source }),
        ),
      ).toEqual([{ line: LineName.of('Delivery'), source }]);
    });

    it('does not refuse the run where it checks out a repository', () => {
      expect(refusalsAt({ needsCheckout: true, checkouts: [widgets] })).toEqual(
        [],
      );
    });

    it('does not refuse a run that needs no checkout', () => {
      expect(refusalsAt({})).toEqual([]);
    });

    it('refuses the run where the workspace has no GitHub to check its repositories out through, and names them', () => {
      expect(
        refusalsAt({ needsCheckout: true, checkouts: [widgets] }, LINE, false),
      ).toEqual([
        {
          code: 'workspace_has_no_github',
          repositories: [Repository.of('acme/widgets')],
        },
      ]);
    });

    it('asks for no GitHub where the run checks nothing out', () => {
      expect(refusalsAt({}, LINE, false)).toEqual([]);
    });
  });

  it('does not refuse the run for a secret the profile does not inject', () => {
    expect(refusalsWith([known('SENTRY_TOKEN', true)])).toEqual([]);
  });

  it('orders the secrets the profile names, with where each is bound, and not those its MCP servers get', () => {
    const viewer = known('STAGING_VIEWER', false, ['staging.example.com']);
    const linear = known('LINEAR_API_KEY', false, ['api.linear.app']);

    expect(
      orderWith([viewer, known('SENTRY_TOKEN', false), linear])?.boundSecrets,
    ).toEqual([viewer]);
  });
});

describe('handoverOf', () => {
  const ORDER = {
    options: LINE.optionsFrom(TRIAGE),
    resumeOptions: LINE.resumeOptionsAt(TRIAGE),
    noteLimit: 0,
    owesPullRequest: true,
  };
  const words = (options: readonly { readonly word: string }[]) =>
    options.map((each) => each.word);

  it('offers the line run where it may hand over, and nothing to resume', () => {
    const handover = handoverOf(ORDER, false);

    expect(handover.options).toEqual(ORDER.options);
    expect(handover.resumeOptions).toEqual([]);
    expect(handover.owesPullRequest).toBe(true);
  });

  it('offers a person’s turn no handover, only where the line resumes', () => {
    const handover = handoverOf(ORDER, true);

    expect(handover.options).toEqual([]);
    expect(words(handover.resumeOptions)).toEqual(['triage', 'done']);
    expect(handover.owesPullRequest).toBe(false);
  });
});

describe('orderAt, for a station that opens pull requests', () => {
  const PULL_REQUEST = Tool.of('pull-request');
  const SHIPPING = SkillKey.of('shipping');
  const reviewing = (input: { tools?: Tool[]; skills?: SkillKey[] }) =>
    lineMapOf({
      ...LINE_PARTS,
      stations: [
        LINE_PARTS.stations[0],
        stationOf({
          id: TRIAGE,
          key: StationKey.of('code-review'),
          name: StationName.of('Code Review'),
          position: 1,
          harness: HarnessId.of('dev'),
          ...input,
        }),
        LINE_PARTS.stations[2],
      ],
    });
  const owes = (line: LineMap, withoutPullRequest?: boolean) =>
    orderAt({
      at: {
        stationId: TRIAGE,
        resume: Resume.of({}),
        checkouts: [],
        withoutPullRequest,
      },
      line,
      harnesses: HarnessCatalogue.of([HarnessId.of('dev')]),
      ready: [{ key: SHIPPING, tools: [PULL_REQUEST] }],
      profiles: [],
      boundSecrets: [],
      connectedToGitHub: true,
    })?.owesPullRequest;

  it('owes the task a pull request while it has none, from the station’s tools or a skill’s', () => {
    expect(owes(reviewing({ tools: [PULL_REQUEST] }), true)).toBe(true);
    expect(owes(reviewing({ skills: [SHIPPING] }), true)).toBe(true);
  });

  it('owes none once the task has one, or where the station has no pull-request tool', () => {
    expect(owes(reviewing({ tools: [PULL_REQUEST] }), false)).toBe(false);
    expect(owes(reviewing({ tools: [PULL_REQUEST] }))).toBe(false);
    expect(owes(reviewing({ tools: [Tool.of('checks')] }), true)).toBe(false);
  });
});
