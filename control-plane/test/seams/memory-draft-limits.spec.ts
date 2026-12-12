import type { LinesPort } from '@maintenance/application/ports/lines.port';
import { noLessons } from '@maintenance/application/services/brief-lessons.fake-spec';
import { PatternFiling } from '@maintenance/application/services/pattern-filing.service';
import { noLinking } from '@maintenance/application/services/pattern-linking.fake-spec';
import { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import type { CorrectionRepository } from '@maintenance/domain/repositories/correction.repository';
import type { PatternRepository } from '@maintenance/domain/repositories/pattern.repository';
import { MEMORY_DRAFT_LIMIT } from '@maintenance/domain/services/memory-draft';
import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import {
  MAX_EXAMPLE_STEPS,
  MAX_FINDING_TARGETS,
  UsageFinding,
} from '@maintenance/domain/value-objects/usage-finding.vo';
import { Routes } from '@maintenance/infrastructure/acl/routes.adapter';
import type { RetirementProposalsPort } from '@memory/application/ports/retirement-proposals.port';
import type { StandingMemoriesPort } from '@memory/application/ports/standing-memories.port';
import { ProposedMemories } from '@memory/application/services/proposed-memories.service';
import type { MemoryProposalSet } from '@memory/domain/aggregates/memory-proposal-set.aggregate';
import type { MemoryProposalSetRepository } from '@memory/domain/repositories/memory-proposal-set.repository';
import type { StationSearchRequestsPort } from '@replays/application/ports/station-search-requests.port';
import { partial } from '@shared-kernel/domain/partial.fake-spec';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { UserId } from '@shared-kernel/domain/value-objects/user-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-11-30T12:00:00.000Z');

const STATION = StationId.of('station_build');

const atTheLimits = (): Pattern =>
  Pattern.ofFinding({
    id: PatternId.of('pattern_rediscovery'),
    workspaceId: WorkspaceId.of('ws_1'),
    teamId: TeamId.of('team_1'),
    lineId: LineId.of('line_1'),
    finding: UsageFinding.found({
      detector: 'rediscovery',
      stationId: STATION,
      subject: null,
      summary:
        'Implementation runs read repo/src/routes.ts before their first change',
      proposal: null,
      measure: { value: 80, threshold: 60, unit: '% of runs', currency: null },
      runs: 10,
      tasks: 3,
      from: NOW,
      to: NOW,
      agentFingerprint: null,
      facts: [
        { label: 'Read before the first change', value: 'x'.repeat(2_000) },
      ],
      examples: [
        {
          runId: RunId.of('run_1'),
          taskId: TaskId.of('task_1'),
          beganAt: NOW,
          note: 'Read repo/src/routes.ts',
          output: null,
          steps: Array.from({ length: MAX_EXAMPLE_STEPS }, (_, n) => n * 3),
        },
      ],
      namedTasks: [],
      targets: Array.from({ length: MAX_FINDING_TARGETS }, (_, n) =>
        JSON.stringify([
          'read',
          `repo/src/${String(n).padStart(2, '0')}/${'x'.repeat(80)}.ts`,
        ]),
      ),
    }),
    now: NOW,
    surfaces: true,
  });

describe('a memory drafted from runs, as the memory context takes it', () => {
  it('is proposed with as many cited steps and as long a body as maintenance drafts', async () => {
    const pattern = atTheLimits();
    const added: MemoryProposalSet[] = [];
    let id = 0;
    const memories = new ProposedMemories(
      partial<MemoryProposalSetRepository>({
        forTaskLocked: async () => null,
        add: async (set) => {
          added.push(set);
        },
      }),
      partial<StandingMemoriesPort>({}),
      { inTransaction: (work) => work() },
      {
        generate: () => {
          id += 1;
          return `id_${id}`;
        },
      },
      { now: () => NOW, sleep: async () => {} },
    );
    const filing = new PatternFiling(
      partial<PatternRepository>({
        find: async () => pattern,
        ofLineLocked: async () => [pattern],
        save: async () => {},
      }),
      partial<CorrectionRepository>({}),
      partial<LinesPort>({
        line: async () => ({
          id: LineId.of('line_1'),
          workspaceId: WorkspaceId.of('ws_1'),
          teamId: TeamId.of('team_1'),
          name: 'Delivery',
          repositories: [],
          enabled: true,
          files: false,
          searches: false,
          maxOpen: 1,
          searchMaxOpen: 1,
          needsStation: false,
          stationWarning: null,
          stationDelivers: null,
          station: {
            id: STATION,
            name: 'Implementation',
            prompt: null,
            delivers: 'itself' as const,
            deliveryNote: null,
          },
          stations: [
            {
              id: STATION,
              name: 'Implementation',
              prompt: null,
              delivers: 'itself' as const,
              deliveryNote: null,
            },
          ],
          source: null,
        }),
      }),
      partial({}),
      new Routes(
        partial<StationSearchRequestsPort>({}),
        memories,
        partial<RetirementProposalsPort>({}),
        partial({}),
      ),
      noLessons,
      noLinking,
      { now: () => NOW, sleep: async () => {} },
      { inTransaction: (work) => work() },
    );

    const filed = await filing.file(pattern.id, UserId.of('user_1'));
    const proposals = added.flatMap((each) => each.proposals);

    expect(filed.route).toMatchObject({ kind: 'memory' });
    expect(proposals.map((each) => each.provenance.steps.length)).toEqual([
      MAX_EXAMPLE_STEPS,
    ]);
    expect(proposals).toHaveLength(1);
    expect(proposals[0]?.body.value.length).toBeLessThanOrEqual(
      MEMORY_DRAFT_LIMIT,
    );
    expect(proposals[0]?.body.value.length).toBeGreaterThan(
      MEMORY_DRAFT_LIMIT - 100,
    );
    expect(proposals[0]?.body.value).toMatch(/ and \d+ more\. Start there\.$/);
    expect(proposals).toMatchObject([
      { forgets: null, stage: { kind: 'proposed' } },
    ]);
  });
});
