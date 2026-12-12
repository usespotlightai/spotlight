/**
 * Semi-live verification of the automatic improvement loop, run by hand before a release:
 *
 *   SPOTLIGHT_SEMI_LIVE_ENV_FILE=<dev stack .env> npm run test:semi-live
 *
 * The golden-path e2e proves the loop's mechanics with every agent faked. This suite checks, for a few dollars, the
 * two things it fakes, on stored real work from the dev stack's database:
 *
 * - (A) whether the product's judge agrees with the team: it judges the stored first runs people accepted and sent
 *   back, on their own steps and change against the change people accepted, as a calibration judges the work people
 *   sent back, and reads the passing rates against the product's calibration bars.
 * - (B) whether the search agent proposes a sensible fix: it runs the first proposal step of a search for patterns
 *   whose cause is known, and reads its candidate with a rubric per pattern. Nothing is replayed.
 *
 * It needs the dev stack: its database (opened read-only; every transaction refuses writes), the Claude Code token its
 * runners use, Go to build the `spotlight` CLI, and a Claude Code binary (SPOTLIGHT_SEMI_LIVE_CLAUDE, else `claude`).
 * The product's code runs as compiled providers that are never started; the judge's and the search agent's sessions
 * run as headless Claude Code sessions on this machine with the product's own briefings, files and result checks.
 *
 * - SPOTLIGHT_SEMI_LIVE_CAP_USD: the hard cost cap, $5 by default. Each session's budget leaves a margin for the overrun
 *   past its own budget a session may make; each part (judge 60 %, proposals 40 % when both run) can pass its share by
 *   at most one overrun larger than any before it.
 * - SPOTLIGHT_SEMI_LIVE_SCRATCH: where the working copies and the JSON report go (a temporary folder by default).
 * - SPOTLIGHT_SEMI_LIVE_REPOSITORY: a local clone of the team's repository, checked out as each session's working copy.
 * - SPOTLIGHT_SEMI_LIVE_PARTS: `judge`, `proposals` or both (the default), comma-separated.
 * - SPOTLIGHT_SEMI_LIVE_SIDES: `accepted`, `sent-back` or both (the default), the sides the judge reads.
 * - SPOTLIGHT_SEMI_LIVE_RUNS_PER_SIDE: judge only the first this many runs of each side, for a quick check.
 * - SPOTLIGHT_SEMI_LIVE_FREEZE=1 with SPOTLIGHT_SEMI_LIVE_TEAM: picks the stored runs again and rewrites fixture.json.
 *
 * Never in CI: the default projects do not include it, and it skips itself without SPOTLIGHT_SEMI_LIVE=1 or without
 * SPOTLIGHT_SEMI_LIVE_ENV_FILE.
 */
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';

import {
  RESULT_CHECKS,
  type ResultChecksPort,
} from '@assist/application/ports/result-checks.port';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { LocalAgentApi } from './support/agent-api';
import { builtCli, type Scratch, scratchOf } from './support/agent-workspace';
import {
  ClaudeCodeAssistSessions,
  type RunAgent,
} from './support/claude-code-assist-sessions';
import { CostCapReached, CostLedger } from './support/cost-ledger';
import { type DevStack, devStackOf } from './support/dev-stack';
import {
  type JudgedRunFixture,
  readFixture,
  type Side,
  writeFixture,
} from './support/fixture';
import { freezeJudgedRuns } from './support/freeze';
import {
  agreementOf,
  type JudgedRunResult,
  judgeStoredRun,
} from './support/judge-agreement';
import { type ProposalResult, proposeFor } from './support/proposal-quality';
import {
  redacted,
  type SemiLiveReport,
  summaryOf,
  writeReport,
} from './support/report';
import {
  openSemiLiveApp,
  type SemiLiveApp,
  SemiLiveLeases,
} from './support/semi-live-app';
import { semiLiveSettings } from './support/settings';

const SETTINGS = semiLiveSettings();

// What one session may spend, and the least the cap must leave to start one.
const JUDGE_SESSION_USD = { most: 0.6, least: 0.1 };

const PROPOSAL_SESSION_USD = { most: 1.25, least: 0.4 };

const RUNS_PER_SIDE = 20;

// Each part spends from its own share of the cap, so that neither starves the other; one part alone has the whole cap.
const PROPOSALS_SHARE = 0.4;

const sharesOf = (
  cap: number,
  parts: ReadonlySet<string>,
): { readonly judge: number; readonly proposals: number } =>
  parts.has('judge') && parts.has('proposals')
    ? { judge: cap * (1 - PROPOSALS_SHARE), proposals: cap * PROPOSALS_SHARE }
    : { judge: cap, proposals: cap };

interface Run {
  readonly stack: DevStack;
  readonly scratch: Scratch;
  readonly api: LocalAgentApi;
  readonly ledgers: {
    readonly judge: CostLedger;
    readonly proposals: CostLedger;
  };
  readonly leases: SemiLiveLeases;
  readonly sessions: ClaudeCodeAssistSessions;
  readonly app: SemiLiveApp;
  readonly pool: Pool;
}

const agentOf =
  (pool: Pool) =>
  async (run: string): Promise<RunAgent> => {
    const { rows } = await pool.query<{
      model: string | null;
      effort: string | null;
    }>('select model, effort from run_fact where run_id = $1', [run]);

    return { model: rows[0]?.model ?? null, effort: rows[0]?.effort ?? null };
  };

// Alternating sides, so that a run the cap stops still reads both.
const alternating = (
  accepted: readonly JudgedRunFixture[],
  sentBack: readonly JudgedRunFixture[],
): readonly { readonly run: JudgedRunFixture; readonly side: Side }[] =>
  Array.from(
    { length: Math.max(accepted.length, sentBack.length) },
    (_, at) => [
      ...accepted
        .slice(at, at + 1)
        .map((run) => ({ run, side: 'accepted' as const })),
      ...sentBack
        .slice(at, at + 1)
        .map((run) => ({ run, side: 'sent-back' as const })),
    ],
  ).flat();

const openRun = async (): Promise<Run> => {
  const stack = devStackOf(SETTINGS);
  const scratch = scratchOf(
    SETTINGS.scratch ?? mkdtempSync(`${tmpdir()}/spotlight-semi-live-`),
  );
  const api = await LocalAgentApi.open();
  const shares = sharesOf(SETTINGS.capUsd, SETTINGS.parts);
  const ledgers = {
    judge: new CostLedger(shares.judge),
    proposals: new CostLedger(shares.proposals),
  };
  const leases = new SemiLiveLeases();
  const pool = new Pool({ connectionString: stack.databaseUrl, max: 2 });
  const opened: { app: SemiLiveApp | null } = { app: null };
  const sessions = new ClaudeCodeAssistSessions({
    scratch,
    stack,
    api,
    ledger: ledgers.judge,
    claude: SETTINGS.claude,
    repository: SETTINGS.repository,
    agentOf: agentOf(pool),
    checks: () => {
      if (!opened.app) {
        throw new Error('the app is not open');
      }

      return opened.app.get<ResultChecksPort>(RESULT_CHECKS);
    },
    perSessionUsd: JUDGE_SESSION_USD.most,
    leastUsd: JUDGE_SESSION_USD.least,
  });

  builtCli(scratch);
  opened.app = await openSemiLiveApp(stack, { sessions, leases });

  return {
    stack,
    scratch,
    api,
    ledgers,
    leases,
    sessions,
    app: opened.app,
    pool,
  };
};

// Without the dev stack's credentials there is nothing to run against: the suite skips rather than fails.
describe.skipIf(!SETTINGS.on || SETTINGS.envFile === null)(
  'the improvement loop, semi-live',
  () => {
    const startedAt = new Date();
    const judged: JudgedRunResult[] = [];
    const proposed: ProposalResult[] = [];
    const state: { run: Run | null; aborted: string | null } = {
      run: null,
      aborted: null,
    };

    const opened = (): Run => {
      if (!state.run) {
        throw new Error('the semi-live run did not open');
      }

      return state.run;
    };

    beforeAll(async () => {
      state.run = await openRun();
    });

    afterAll(async () => {
      const { run } = state;

      if (!run) {
        return;
      }

      if (!SETTINGS.freezing) {
        const report: SemiLiveReport = redacted(
          {
            startedAt: startedAt.toISOString(),
            endedAt: new Date().toISOString(),
            capUsd: SETTINGS.capUsd,
            spentUsd: run.ledgers.judge.spent + run.ledgers.proposals.spent,
            aborted: state.aborted,
            judge: {
              agreement: [
                agreementOf('accepted', judged),
                agreementOf('sent-back', judged),
              ],
              runs: judged,
              sessions: run.sessions.records,
            },
            proposals: proposed,
            charges: [...run.ledgers.judge.all, ...run.ledgers.proposals.all],
          },
          [
            run.stack.oauthToken,
            decodeURIComponent(new URL(run.stack.databaseUrl).password),
            run.api.token,
          ],
        );
        const file = writeReport(run.scratch.root, report);

        process.stdout.write(`\n${summaryOf(report)}\nreport: ${file}\n`);
      }

      await run.app.close();
      await run.pool.end();
      await run.api.close();
    });

    const guarded = async (work: () => Promise<void>): Promise<void> => {
      try {
        await work();
      } catch (error) {
        if (error instanceof CostCapReached) {
          state.aborted = error.message;
        }
        throw error;
      }
    };

    it('reads the dev stack through a connection that refuses writes', async () => {
      await expect(
        opened().pool.query('create temporary table semi_live_probe (x int)'),
      ).rejects.toThrow(/read-only/);
    });

    it.runIf(SETTINGS.freezing)(
      'freezes the stored runs it judges',
      async () => {
        const run = opened();

        if (SETTINGS.team === null) {
          throw new Error(
            'Set SPOTLIGHT_SEMI_LIVE_TEAM to the team whose runs to pick',
          );
        }

        const picked = await freezeJudgedRuns(
          run.app,
          run.stack.databaseUrl,
          SETTINGS.team,
          RUNS_PER_SIDE,
        );

        writeFixture({
          ...readFixture(),
          frozenAt: new Date().toISOString(),
          judge: picked,
        });

        expect(picked.accepted.length).toBeGreaterThan(0);
        expect(picked.sentBack.length).toBeGreaterThan(0);
      },
    );

    it.skipIf(SETTINGS.freezing || !SETTINGS.parts.has('proposals'))(
      'the search agent proposes a fix for the known cause of each pattern',
      async () => {
        const run = opened();

        await guarded(async () => {
          for (const pattern of readFixture().proposals) {
            proposed.push(
              await proposeFor(
                {
                  app: run.app,
                  leases: run.leases,
                  scratch: run.scratch,
                  stack: run.stack,
                  api: run.api,
                  ledger: run.ledgers.proposals,
                  claude: SETTINGS.claude,
                  repository: SETTINGS.repository,
                  perSessionUsd: PROPOSAL_SESSION_USD.most,
                  leastUsd: PROPOSAL_SESSION_USD.least,
                },
                pattern,
              ),
            );
          }
        });

        expect(
          proposed
            .filter((each) => !each.passes)
            .map((each) => `${each.patternId}: ${each.why}`),
        ).toEqual([]);
      },
    );

    it.skipIf(SETTINGS.freezing || !SETTINGS.parts.has('judge'))(
      "the judge agrees with the team's accepted and sent-back runs",
      async () => {
        const run = opened();
        const { judge } = readFixture();
        const perSide = SETTINGS.runsPerSide ?? RUNS_PER_SIDE;
        const sideOf = (side: Side, runs: readonly JudgedRunFixture[]) =>
          SETTINGS.sides.has(side) ? runs.slice(0, perSide) : [];

        await guarded(async () => {
          for (const each of alternating(
            sideOf('accepted', judge.accepted),
            sideOf('sent-back', judge.sentBack),
          )) {
            judged.push(await judgeStoredRun(run.app, each.run, each.side));
          }
        });

        expect(
          (['accepted', 'sent-back'] as const)
            .filter((side) => SETTINGS.sides.has(side))
            .flatMap((side) => {
              const agreement = agreementOf(side, judged);

              return [agreement.meetsBar, agreement.enough];
            }),
        ).not.toContain(false);
      },
    );
  },
);
