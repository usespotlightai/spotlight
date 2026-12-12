import { spawn } from 'node:child_process';

/**
 * One headless Claude Code session on this machine, as a runner's sandbox would start it for a run: the briefing is
 * the opening message, on the run's model and effort. Outside the sandbox, the session may only read, edit files inside
 * its working directory (accepted edits), and run the `spotlight` CLI and read-only shell commands; every other tool is
 * refused, as nobody answers a permission prompt.
 */
export interface ClaudeCodeSession {
  readonly binary: string;
  readonly cwd: string;
  readonly briefing: string;
  readonly model: string | null;
  readonly effort: string | null;
  readonly budgetUsd: number;
  readonly env: Readonly<Record<string, string>>;
}

export interface ClaudeCodeEnding {
  // What the session reported it cost; its whole budget when it ended without saying, as it may have spent it.
  readonly costUsd: number;
  readonly turns: number;
  readonly failed: boolean;
  readonly reason: string | null;
}

const ALLOWED_TOOLS = [
  'Read',
  'Grep',
  'Glob',
  'TodoWrite',
  'Bash(spotlight:*)',
  'Bash(ls:*)',
  'Bash(cat:*)',
  'Bash(head:*)',
  'Bash(tail:*)',
  'Bash(wc:*)',
  'Bash(grep:*)',
  'Bash(jq:*)',
  'Bash(diff:*)',
  'Bash(git log:*)',
  'Bash(git show:*)',
  'Bash(git diff:*)',
  'Bash(git status:*)',
];

const DISALLOWED_TOOLS = ['WebFetch', 'WebSearch', 'Task', 'Agent'];

// Short names the station config may give; Claude Code takes these and full model ids alike.
const modelArgs = (model: string | null): string[] =>
  model === null ? [] : ['--model', model];

const effortArgs = (effort: string | null): string[] =>
  effort === null ? [] : ['--effort', effort];

interface ResultMessage {
  readonly total_cost_usd?: number;
  readonly num_turns?: number;
  readonly is_error?: boolean;
  readonly subtype?: string;
}

const isResult = (value: unknown): value is ResultMessage =>
  typeof value === 'object' && value !== null;

const endingOf = (
  stdout: string,
  code: number | null,
  budgetUsd: number,
): ClaudeCodeEnding => {
  const lines = stdout.trim().split('\n');
  const last = lines[lines.length - 1] ?? '';

  try {
    const parsed: unknown = JSON.parse(last);

    if (isResult(parsed)) {
      return {
        costUsd: parsed.total_cost_usd ?? budgetUsd,
        turns: parsed.num_turns ?? 0,
        failed: parsed.is_error === true || code !== 0,
        reason:
          parsed.is_error === true || code !== 0
            ? (parsed.subtype ?? `exit ${code}`)
            : null,
      };
    }
  } catch {
    // Read below as a session that ended without its result.
  }

  return {
    costUsd: budgetUsd,
    turns: 0,
    failed: true,
    reason: `exit ${code}, no result; charged its whole budget`,
  };
};

export const runClaudeCode = (
  session: ClaudeCodeSession,
): Promise<ClaudeCodeEnding> =>
  new Promise((resolve, reject) => {
    const child = spawn(
      session.binary,
      [
        '--print',
        '--output-format',
        'json',
        '--permission-mode',
        'acceptEdits',
        '--allowedTools',
        ...ALLOWED_TOOLS,
        '--disallowedTools',
        ...DISALLOWED_TOOLS,
        '--strict-mcp-config',
        '--max-budget-usd',
        session.budgetUsd.toFixed(2),
        ...modelArgs(session.model),
        ...effortArgs(session.effort),
      ],
      {
        cwd: session.cwd,
        env: session.env,
        stdio: ['pipe', 'pipe', 'pipe'],
      },
    );
    let stdout = '';

    child.stdout.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf8');
    });
    child.stderr.resume();
    child.on('error', reject);
    child.on('close', (code) =>
      resolve(endingOf(stdout, code, session.budgetUsd)),
    );
    child.stdin.end(session.briefing);
  });
