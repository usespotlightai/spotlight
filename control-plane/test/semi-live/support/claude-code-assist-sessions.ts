import type {
  AssistOrder,
  AssistSessionsPort,
  AssistState,
  AssistWithdrawalsPort,
  Withdrawal,
} from '@assist/application/ports/assist-sessions.port';
import type { ResultChecksPort } from '@assist/application/ports/result-checks.port';
import type { JsonValue } from '@shared-kernel/domain/json-value';
import { isJsonValue } from '@shared-kernel/domain/json-value';

import type { LocalAgentApi } from './agent-api';
import { type Scratch, sessionEnv, workingCopy } from './agent-workspace';
import { runClaudeCode } from './claude-code';
import type { CostLedger } from './cost-ledger';
import type { DevStack } from './dev-stack';

/** The harness, model and effort a run ran on: an assist session takes those of the run it is based on. */
export interface RunAgent {
  readonly model: string | null;
  readonly effort: string | null;
}

export interface SessionRecord {
  readonly key: string;
  readonly basedOnRun: string;
  readonly model: string | null;
  readonly effort: string | null;
  readonly costUsd: number;
  readonly turns: number;
  readonly submitted: boolean;
  readonly rejectedSubmissions: number;
  readonly failure: string | null;
}

export interface ClaudeCodeAssistDeps {
  readonly scratch: Scratch;
  readonly stack: DevStack;
  readonly api: LocalAgentApi;
  readonly ledger: CostLedger;
  readonly claude: string;
  readonly repository: string | null;
  readonly agentOf: (run: string) => Promise<RunAgent>;
  readonly checks: () => ResultChecksPort;
  // Most one session may spend, and the least the cap must leave to start one.
  readonly perSessionUsd: number;
  readonly leastUsd: number;
}

const ASSIST_FOLDER = '.spotlight/assist';

/**
 * The product's assist sessions port, served on this machine: each session the product orders runs at once as a
 * headless Claude Code session with the product's own briefing, files and result schema, and its `spotlight submit` is
 * checked by the product's own result checks. It answers as the product's sessions do: the same key reports the same
 * session, and a session that submitted nothing failed with no result.
 */
export class ClaudeCodeAssistSessions
  implements AssistSessionsPort, AssistWithdrawalsPort
{
  private readonly settled = new Map<string, AssistState>();

  readonly records: SessionRecord[] = [];

  constructor(private readonly deps: ClaudeCodeAssistDeps) {}

  async request(order: AssistOrder): Promise<AssistState> {
    const id = `${order.workspaceId}|${order.purpose}|${order.key}`;
    const known = this.settled.get(id);

    if (known) {
      return known;
    }

    const state = await this.ran(order);

    this.settled.set(id, state);

    return state;
  }

  // A session runs as it is ordered, so none is left to take back.
  async withdraw(): Promise<Withdrawal> {
    return 'under-way';
  }

  private async ran(order: AssistOrder): Promise<AssistState> {
    const { deps } = this;
    const agent = await deps.agentOf(order.basedOnRun);
    const budget = deps.ledger.budgetFor(deps.perSessionUsd, deps.leastUsd);
    const files = Object.fromEntries(
      Object.entries(order.files).map(([name, content]) => [
        `${ASSIST_FOLDER}/${name}`,
        content,
      ]),
    );
    const cwd = workingCopy(deps.scratch, 'assist', deps.repository, files);
    const submission: { result: JsonValue | null; rejected: number } = {
      result: null,
      rejected: 0,
    };

    deps.api.serve({
      '/submit': async (body) => {
        const submitted =
          typeof body === 'object' && body !== null && 'result' in body
            ? body.result
            : undefined;
        const checked = deps.checks().check(order.resultSchema, submitted);

        if (!checked.fits) {
          submission.rejected += 1;

          return {
            status: 422,
            body: {
              errors: checked.issues.map((issue) => ({
                path: issue.path.map(String).join('.'),
                message: issue.message,
                severity: 'error',
              })),
            },
          };
        }

        submission.result = isJsonValue(checked.result) ? checked.result : null;

        return { status: 200, body: { accepted: true } };
      },
    });

    const ending = await runClaudeCode({
      binary: deps.claude,
      cwd,
      briefing: order.briefing,
      model: agent.model,
      effort: agent.effort,
      budgetUsd: budget,
      env: sessionEnv(deps.scratch, deps.stack, deps.api),
    });

    deps.api.serve({});

    const { result, rejected } = submission;
    deps.ledger.charge(`${order.purpose} ${order.key}`, ending.costUsd, budget);
    this.records.push({
      key: order.key,
      basedOnRun: order.basedOnRun,
      model: agent.model,
      effort: agent.effort,
      costUsd: ending.costUsd,
      turns: ending.turns,
      submitted: result !== null,
      rejectedSubmissions: rejected,
      failure: ending.reason,
    });

    const usage = {
      inputTokens: null,
      outputTokens: null,
      cost: { amount: ending.costUsd, currency: 'USD' },
    };

    return result === null
      ? { status: 'failed', reason: 'no-result', usage }
      : {
          status: 'submitted',
          result,
          usage,
          model: `claude-code${agent.model === null ? '' : `/${agent.model}`}`,
        };
  }
}
