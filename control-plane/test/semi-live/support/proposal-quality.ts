import { randomUUID } from 'node:crypto';

import {
  LINES as MAINTAINED_LINES,
  type LinesPort as MaintainedLinesPort,
} from '@maintenance/application/ports/lines.port';
import {
  PATTERNS,
  type PatternRepository,
} from '@maintenance/domain/repositories/pattern.repository';
import { searchEvidenceOf } from '@maintenance/domain/services/search-evidence';
import { searchHypothesisOf } from '@maintenance/domain/services/search-hypothesis';
import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import { searchAskNameOf } from '@maintenance/infrastructure/acl/search-ask-name';
import { searchedPatternOf } from '@maintenance/infrastructure/acl/searched-pattern';
import { LINES, type LinesPort } from '@replays/application/ports/lines.port';
import {
  SEARCH_LESSONS,
  type SearchLessonsPort,
} from '@replays/application/ports/search-lessons.port';
import { reproductionText } from '@replays/application/rendering/pattern-reproduction';
import { SearchBriefing } from '@replays/application/rendering/search-briefing';
import { patternAimOf } from '@replays/application/services/pattern-aim-of';
import { StationConfigs } from '@replays/application/services/station-configs.service';
import { sameField } from '@replays/domain/services/field-comparison';
import { unsearchableChanges } from '@replays/domain/services/searchable-changes';
import { Money } from '@replays/domain/value-objects/money.vo';
import { SearchBudget } from '@replays/domain/value-objects/search-budget.vo';
import { StationBlock } from '@replays/domain/value-objects/station-block.vo';
import type { LeasedRunFacts } from '@runs/application/ports/run-leases.port';
import {
  CLOCK,
  type ClockPort,
} from '@shared-kernel/application/ports/clock.port';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { SEARCHABLE_FIELDS } from '@shared-kernel/domain/value-objects/searchable-field';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { ReadRunnerHistoryHandler } from '@work/application/queries/handlers/read-runner-history.handler';
import { ReadRunnerHistoryQuery } from '@work/application/queries/read-runner-history.query';
import { RunnerHistoryHttpMapper } from '@work/presentation/http/mappers/runner-history.http.mapper';

import type { Answer, LocalAgentApi } from './agent-api';
import { type Scratch, sessionEnv, workingCopy } from './agent-workspace';
import { runClaudeCode } from './claude-code';
import type { CostLedger } from './cost-ledger';
import type { DevStack } from './dev-stack';
import type { PatternFixture } from './fixture';
import { type Proposal, readProposals } from './rubrics';
import type { SemiLiveApp, SemiLiveLeases } from './semi-live-app';

/**
 * The first proposal step of a search the product would start for a stored pattern: the briefing its search agent
 * would get, written by the product's own SearchBriefing from the pattern's own evidence and hypothesis, run once on the
 * station's agent. Its `spotlight history` reads the station's stored runs through the product's history query; its
 * `spotlight candidate` is recorded and read by the pattern's rubric. Nothing is replayed.
 */
export interface ProposalResult {
  readonly patternId: string;
  readonly line: string;
  readonly station: string;
  readonly cause: string;
  readonly rubric: string;
  readonly passes: boolean;
  readonly why: string;
  readonly candidate: string | null;
  readonly proposals: readonly Proposal[];
  readonly rejected: readonly string[];
  readonly historyReads: number;
  readonly model: string | null;
  readonly effort: string | null;
  readonly costUsd: number;
  readonly turns: number;
  readonly failure: string | null;
}

// What a fresh pattern search's first iteration is briefed with. Its iterations and candidates per iteration are the
// product's automatic budget; its ceiling and split come from the line's policy and set, which a search that is never
// started does not have, so these stand in for them.
const SEARCH_SHAPE = {
  ceilingUsd: 25,
  searchedTasks: 10,
  heldOutTasks: 3,
};

export interface ProposalDeps {
  readonly app: SemiLiveApp;
  readonly leases: SemiLiveLeases;
  readonly scratch: Scratch;
  readonly stack: DevStack;
  readonly api: LocalAgentApi;
  readonly ledger: CostLedger;
  readonly claude: string;
  readonly repository: string | null;
  readonly perSessionUsd: number;
  readonly leastUsd: number;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const fieldErrors = (
  problems: readonly { readonly path: string; readonly reason: string }[],
): Answer => ({
  status: 422,
  body: {
    errors: problems.map((each) => ({
      path: each.path,
      message: each.reason,
      severity: 'error',
    })),
  },
});

// A lease that lets the session read the station's whole history, as a run that acts beyond itself may. The history
// reads only its run, team, requester and policy, so the lease leaves the rest of a run's facts out.
const leaseOn = (runId: RunId, team: TeamId): LeasedRunFacts =>
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the facts a history read uses, not a whole run
  ({
    runId,
    team,
    requester: {
      owner: 'semi-live',
      kind: 'search',
      id: runId.value,
      token: null,
      team: team.value,
    },
    policy: {
      holdsTurn: false,
      gated: false,
      actsBeyondItself: true,
      asks: 'recorded',
      listed: false,
      exclusive: false,
      waitsOutHolds: false,
    },
  }) as unknown as LeasedRunFacts;

export const proposeFor = async (
  deps: ProposalDeps,
  fixture: PatternFixture,
): Promise<ProposalResult> => {
  const { app } = deps;
  const lineId = LineId.of(fixture.lineId);
  const stationId = StationId.of(fixture.stationId);
  const pattern = await app
    .get<PatternRepository>(PATTERNS)
    .find(PatternId.of(fixture.patternId));
  const station = await app.get<LinesPort>(LINES).station(lineId, stationId);
  const live = await app
    .get<StationConfigs>(StationConfigs)
    .live(lineId, stationId);

  if (!pattern || !station || !live) {
    throw new Error(
      `pattern ${fixture.patternId} or its station is gone from the dev stack`,
    );
  }

  const now = app.get<ClockPort>(CLOCK).now();
  const evidence = searchEvidenceOf(pattern, now, []);
  const aim = evidence && patternAimOf(searchedPatternOf(evidence));
  // As the product files a pattern to its search: the hypothesis names the Terraform the line's config comes from.
  const line = await app
    .get<MaintainedLinesPort>(MAINTAINED_LINES)
    .line(pattern.lineId);
  const hypothesis = searchHypothesisOf(pattern, line?.source ?? null);
  const agent = live.search?.agent ?? live.agent;
  const lessons = await app.get<SearchLessonsPort>(SEARCH_LESSONS).forSearch({
    workspaceId: fixture.workspaceId,
    teamId: fixture.teamId,
    lineId: fixture.lineId,
    stationId: fixture.stationId,
    asks: [searchAskNameOf(pattern.id)],
  });
  const ceiling = Money.of(SEARCH_SHAPE.ceilingUsd, 'USD');
  const budget = SearchBudget.automatic({
    ceiling,
    iterations: null,
    repeats: null,
  });
  const briefing = SearchBriefing.of({
    stationKey: station.key,
    stationName: station.name,
    lineKey: station.lineKey,
    seed: live.block,
    iteration: 1,
    iterations: budget.iterations,
    perIteration: budget.perIteration,
    left: ceiling,
    ceiling,
    searchedTasks: SEARCH_SHAPE.searchedTasks,
    heldOutTasks: SEARCH_SHAPE.heldOutTasks,
    keep: [],
    objective: aim ? 'pattern' : 'success',
    unwritable: null,
    configCauses: [],
    asks: [hypothesis],
    pattern: aim && {
      shows: aim.shows,
      reproduction: reproductionText(aim),
      provesOnCanary: aim.provesOnCanary,
      runs: aim.runs.map((each) => each.runId.value),
    },
    lessons,
  });
  const runId = RunId.of(randomUUID());
  const proposals: Proposal[] = [];
  const rejected: string[] = [];
  let historyReads = 0;

  deps.leases.hold(leaseOn(runId, TeamId.of(fixture.teamId)));
  deps.api.serve({
    '/history': async (body) => {
      const wanted = isObject(body) ? body : {};
      const text = (key: string): string | null =>
        typeof wanted[key] === 'string' && wanted[key].trim() !== ''
          ? wanted[key].trim()
          : null;
      const answer = await app
        .get<ReadRunnerHistoryHandler>(ReadRunnerHistoryHandler)
        .execute(
          new ReadRunnerHistoryQuery(runId.value, 'semi-live', {
            station: text('station') ?? '',
            line: text('line'),
            fingerprint: text('fingerprint'),
            outcome: text('outcome'),
            since: text('since'),
            last: typeof wanted.last === 'number' ? wanted.last : null,
          }),
        );

      historyReads += 1;

      switch (answer.kind) {
        case 'found':
          return {
            status: 200,
            body: {
              ...JSON.parse(
                JSON.stringify(
                  RunnerHistoryHttpMapper.toResponse(answer.history),
                ),
              ),
              candidates: [],
              seedBlock: live.block.value,
            },
          };
        case 'ambiguous':
          return {
            status: 409,
            body: `Several lines have a station by that key; name one with --line: ${answer.lines.join(', ')}`,
          };
        case 'unknown':
          return { status: 404, body: 'No such station in the team' };
      }
    },
    '/candidates': async (body) => {
      const proposal = isObject(body) ? body : {};
      const name = typeof proposal.name === 'string' ? proposal.name : '';
      const block = proposal.station;

      if (!isObject(block)) {
        rejected.push(`${name}: no station block`);
        return fieldErrors([
          { path: 'station', reason: 'must be the station block' },
        ]);
      }

      const candidate = StationBlock.of(block);
      const problems = unsearchableChanges(live.block, candidate, []).map(
        (each) => ({
          path: each.field.rendered,
          reason: each.reason,
        }),
      );
      const changes = SEARCHABLE_FIELDS.some(
        (field) => !sameField(live.block.value[field], candidate.value[field]),
      );

      if (problems.length > 0 || !changes) {
        rejected.push(
          `${name}: ${problems.map((each) => each.reason).join('; ') || 'runs as the live config does'}`,
        );
        return fieldErrors(
          problems.length > 0
            ? problems
            : [
                {
                  path: 'station',
                  reason:
                    'The candidate runs as the block it starts from does; change it.',
                },
              ],
        );
      }

      proposals.push({
        name,
        hypothesis:
          typeof proposal.hypothesis === 'string' ? proposal.hypothesis : '',
        block,
      });

      return {
        status: 201,
        body: { candidateId: randomUUID(), name, replayId: randomUUID() },
      };
    },
  });

  try {
    const sessionBudget = deps.ledger.budgetFor(
      deps.perSessionUsd,
      deps.leastUsd,
    );
    const ending = await runClaudeCode({
      binary: deps.claude,
      cwd: workingCopy(
        deps.scratch,
        `search-${fixture.patternId.slice(0, 8)}`,
        deps.repository,
      ),
      briefing,
      model: agent?.model ?? null,
      effort: agent?.effort ?? null,
      budgetUsd: sessionBudget,
      env: sessionEnv(deps.scratch, deps.stack, deps.api),
    });

    deps.ledger.charge(
      `search proposal for pattern ${fixture.patternId}`,
      ending.costUsd,
      sessionBudget,
    );

    const reading = readProposals(fixture, live.block.value, proposals);

    return {
      patternId: fixture.patternId,
      line: fixture.line,
      station: fixture.station,
      cause: fixture.cause,
      rubric: fixture.rubric,
      passes: reading.passes,
      why: reading.why,
      candidate: reading.candidate,
      proposals,
      rejected,
      historyReads,
      model: agent?.model ?? null,
      effort: agent?.effort ?? null,
      costUsd: ending.costUsd,
      turns: ending.turns,
      failure: ending.reason,
    };
  } finally {
    deps.api.serve({});
    deps.leases.release(runId);
  }
};
