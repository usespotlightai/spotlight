import { createHash } from 'node:crypto';

import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { ConfigurationProblem } from '@shared-kernel/domain/value-objects/configuration-problem.vo';
import { FieldPath } from '@shared-kernel/domain/value-objects/field-path.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { LineKey } from '@shared-kernel/domain/value-objects/line-key.vo';
import { LineName } from '@shared-kernel/domain/value-objects/line-name.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { StationKey } from '@shared-kernel/domain/value-objects/station-key.vo';
import { StationName } from '@shared-kernel/domain/value-objects/station-name.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { Tool } from '@shared-kernel/domain/value-objects/tool.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { ToolDeclaration } from '@work/application/contracts/tools.contract';
import type { CandidateLines } from '@work/application/services/candidate-lines.service';
import { StationConfigCandidates } from '@work/application/services/station-config-candidates.service';
import { TeamIntegrations } from '@work/application/services/team-integrations.service';
import {
  lineMapOf,
  stationOf,
} from '@work/domain/value-objects/line-map.fake-spec';
import type { LineMap } from '@work/domain/value-objects/line-map.vo';
import { StationConfig } from '@work/domain/value-objects/station-config.vo';
import { describe, expect, it } from 'vitest';

const BUILD = StationId.of('station_build');

const lineWith = (tools: readonly Tool[]): LineMap =>
  lineMapOf({
    id: LineId.of('line_1'),
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TeamId.of('team_1'),
    key: LineKey.of('delivery'),
    name: LineName.of('Delivery'),
    stations: [
      stationOf({
        id: StationId.of('station_backlog'),
        key: StationKey.of('backlog'),
        name: StationName.of('backlog'),
        position: 0,
        kind: 'backlog',
      }),
      stationOf({
        id: BUILD,
        key: StationKey.of('build'),
        name: StationName.of('build'),
        position: 1,
        tools,
      }),
      stationOf({
        id: StationId.of('station_completed'),
        key: StationKey.of('completed'),
        name: StationName.of('completed'),
        position: 2,
        kind: 'completed',
      }),
    ],
  });

const configWith = (
  tools: readonly Tool[],
  rubricHash: string | null = null,
): StationConfig =>
  StationConfig.of(
    {
      prompt: null,
      harness: 'dev',
      model: null,
      effort: null,
      profile: null,
      image: null,
      repositories: [],
      skills: [],
      tools: tools.map((each) => each.value),
      decisions: false,
      memories: false,
      memoryFiles: [],
      ...(rubricHash === null ? {} : { judge: { rubricHash } }),
    },
    sha256,
  );

const declaration = (
  tool: string,
  readOnly: boolean,
  approval: { because: string } | null = null,
): ToolDeclaration => ({
  tool,
  integrationName: tool.split('.')[0] ?? tool,
  description: `Uses ${tool}.`,
  inputs: [],
  approval,
  inferredOutput: null,
  readOnly,
});

const DECLARED: readonly ToolDeclaration[] = [
  declaration('linear.comment', false),
  declaration('linear.get-issue', true),
  declaration('sentry.get-latest-event', true),
  declaration('sentry.get-issue', true, { because: 'It reads private data.' }),
];

const sha256 = (text: string): string =>
  createHash('sha256').update(text).digest('hex');

const liveOf = async (
  stationTools: readonly Tool[],
  onAnyMark: readonly string[],
  rubricHash: string | null = null,
) => {
  const line = lineWith(stationTools);
  const station = line.stationAt(BUILD);

  if (!station) {
    throw new Error('expected the build station');
  }

  const candidates = partial<CandidateLines>({
    live: async () => ({ line, station }),
    configOf: async () => configWith(stationTools, rubricHash),
  });
  const integrations = new TeamIntegrations({
    provided: async (_team, tools) =>
      DECLARED.filter((each) => tools.includes(each.tool)),
    toolsOnMarks: async () => [],
    toolsOnAnyMark: async () => onAnyMark,
  });

  return new StationConfigCandidates(
    candidates,
    integrations,
    { sha256 },
    { problemsIn: () => [], standingAt: async () => [] },
  ).live('line_1', BUILD.value);
};

const trialToolsOf = async (
  stationTools: readonly Tool[],
  onAnyMark: readonly string[],
): Promise<readonly string[] | undefined> =>
  (await liveOf(stationTools, onAnyMark))?.config.trialTools;

describe('StationConfigCandidates', () => {
  it('names the integration tools a replay of the station can call: its own and those on any mark, that change nothing, sorted', async () => {
    expect(
      await trialToolsOf(
        [
          Tool.of('linear.get-issue'),
          Tool.of('linear.comment'),
          Tool.of('checks'),
          Tool.of('open-tasks'),
        ],
        ['sentry.get-latest-event', 'sentry.get-issue', 'linear.get-issue'],
      ),
    ).toEqual(['linear.get-issue', 'sentry.get-latest-event']);
  });

  it('names no tools for a station whose tools all change data', async () => {
    expect(await trialToolsOf([Tool.of('linear.comment')], [])).toEqual([]);
  });

  it('names the config without its judge apart, so a judge-only change keeps it (DOP-69)', async () => {
    const before = await liveOf([], [], 'a'.repeat(64));
    const after = await liveOf([], [], 'b'.repeat(64));

    expect(after?.config.fingerprint).not.toBe(before?.config.fingerprint);
    expect(after?.agentFingerprint).toBe(before?.agentFingerprint);
    expect(after?.agentFingerprint).toBe(
      (await liveOf([], []))?.agentFingerprint,
    );
  });

  it('refuses planned memory files apply would refuse before it reads the candidate, and fingerprints the candidate with the planned files', async () => {
    const line = lineWith([]);
    const station = line.stationAt(BUILD);
    const plannedAt: unknown[] = [];
    const candidates = partial<CandidateLines>({
      live: async () => (station ? { line, station } : null),
      withStation: async () =>
        station ? { ok: true, line, station } : { ok: false, problems: [] },
      configOf: async (_line, _station, memories = []) => {
        plannedAt.push(memories);
        return configWith([], null);
      },
    });
    const problem = ConfigurationProblem.of({
      path: '',
      at: FieldPath.of(['changed', 'memories', 0, 'files', 'retries']),
      reason: 'says what to remember in 1 to 1,000 characters',
    });
    const planned = [
      { line: 'delivery', station: null, files: { retries: 'Retry.\n' } },
    ];
    const validating = (problems: readonly ConfigurationProblem[]) =>
      new StationConfigCandidates(
        candidates,
        new TeamIntegrations({
          provided: async () => [],
          toolsOnMarks: async () => [],
          toolsOnAnyMark: async () => [],
        }),
        { sha256 },
        { problemsIn: () => problems, standingAt: async () => [] },
      ).validate(
        LineId.of('line_1').value,
        BUILD.value,
        {},
        undefined,
        planned,
      );

    expect(await validating([problem])).toEqual({
      ok: false,
      problems: [problem],
    });
    expect(plannedAt).toEqual([]);

    expect((await validating([]))?.ok).toBe(true);
    expect(plannedAt).toEqual([planned, []]);
  });
});
