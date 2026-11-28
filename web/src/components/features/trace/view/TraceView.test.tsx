import {
  render,
  screen,
  waitForElementToBeRemoved,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

import { TraceView } from '@/components/features/trace/view/TraceView';
import type { JournalStepResponseDto, TraceNodeResponseDto } from '@/lib/api';
import type { Trace } from '@/lib/trace';
import { runScoresOf } from '@/test/fixtures/run-scores';

const scores = vi.fn<(runId: string) => unknown>();

vi.mock('@/hooks/api/useRunNetwork', () => ({
  useRunNetwork: () => ({
    data: {
      runId: 'run_1',
      attempt: 1,
      egressEnforcement: null,
      connections: [],
    },
    isPending: false,
    isFetching: false,
    errorUpdateCount: 0,
  }),
}));

vi.mock('@/hooks/api/useRunScores', () => ({
  useRunScores: (_teamId: string, runId: string) => ({
    data: scores(runId),
    isPending: false,
    isFetching: false,
    errorUpdateCount: 0,
  }),
}));

vi.mock('@/hooks/api/useMembers', () => ({
  useMembers: () => ({ data: [] }),
}));

const AT = Date.UTC(2026, 7, 29, 12, 0, 0);
const iso = (ms: number) => new Date(AT + ms).toISOString();

const step = (
  part: Partial<JournalStepResponseDto> & { text: string; startedAt: string },
): JournalStepResponseDto => ({
  kind: 'tool',
  status: 'completed',
  tool: 'execute',
  detail: null,
  ms: 1_000,
  locations: [],
  input: null,
  output: null,
  change: null,
  ...part,
});

const node = (
  part: Partial<TraceNodeResponseDto> & { id: string; name: string },
): TraceNodeResponseDto => ({
  kind: 'step',
  startedAt: iso(0),
  ms: 1_000,
  category: 'agent',
  spend: null,
  step: null,
  place: null,
  span: null,
  connection: null,
  egressEnforcement: null,
  children: [],
  ...part,
});

const trace = (): Trace => ({
  startedAt: iso(0),
  ms: 60_000,
  rows: 8,
  errors: 1,
  roots: [
    node({
      id: 'run:run_1',
      name: 'Implementation',
      kind: 'run',
      ms: 60_000,
      spend: {
        known: true,
        totalCost: 0.066,
        meteredCost: null,
        currency: 'USD',
      },
      children: [
        node({
          id: 'run_1:prepare',
          name: 'Prepare',
          kind: 'phase',
          category: 'overhead',
          ms: 10_000,
          children: [
            node({
              id: 'run_1:step:0',
              name: 'prepare',
              category: 'overhead',
              startedAt: iso(1_000),
              ms: 8_000,
              step: step({
                kind: 'hook',
                text: 'prepare',
                startedAt: iso(1_000),
                ms: 8_000,
              }),
            }),
          ],
        }),
        node({
          id: 'run_1:turn',
          name: 'Turn · claude-code',
          kind: 'phase',
          startedAt: iso(12_000),
          ms: 38_000,
          children: [
            node({
              id: 'run_1:step:1',
              name: 'npm test',
              category: 'failed',
              startedAt: iso(20_000),
              ms: 5_000,
              step: step({
                text: 'npm test',
                status: 'failed',
                startedAt: iso(20_000),
                ms: 5_000,
                detail: 'sh: vitest: command not found',
                locations: [{ path: 'src/queue.ts', line: 12 }],
              }),
            }),
            node({
              id: 'span:s1',
              name: 'llm_request',
              kind: 'span',
              startedAt: iso(30_000),
              ms: 4_350,
              span: {
                id: 's1',
                parentId: null,
                name: 'claude_code.llm_request',
                startedAt: iso(30_000),
                ms: 4_350,
                failed: false,
                attributes: [
                  { name: 'gen_ai.request.model', value: 'claude-opus-5' },
                  { name: 'gen_ai.request.temperature', value: '0.7' },
                ],
              },
            }),
            node({
              id: 'run_1:step:2',
              name: 'Message',
              startedAt: iso(35_000),
              ms: 400,
              step: step({
                kind: 'message',
                text: 'vitest is missing from the image',
                startedAt: iso(35_000),
                ms: 400,
              }),
            }),
          ],
        }),
        node({
          id: 'run_1:publish',
          name: 'Publish',
          kind: 'phase',
          category: 'overhead',
          startedAt: iso(50_000),
          ms: 10_000,
        }),
      ],
    }),
  ],
});

const view = (over: Parameters<typeof runScoresOf>[2] = {}) => {
  scores.mockImplementation((runId: string) =>
    runScoresOf(runId, 'task_1', over),
  );
  return render(<TraceView trace={trace()} teamId="team_1" />);
};

const rows = () => within(screen.getByRole('list')).getAllByRole('listitem');

describe('TraceView', () => {
  it('lays the run out as its phases and what happened in them', () => {
    view();

    expect(rows().map((row) => row.textContent)).toEqual([
      expect.stringContaining('Implementation'),
      expect.stringContaining('Prepare'),
      expect.stringContaining('prepare'),
      expect.stringContaining('Turn · claude-code'),
      expect.stringContaining('npm test'),
      expect.stringContaining('llm_request'),
      expect.stringContaining('Message'),
      expect.stringContaining('Publish'),
    ]);
  });

  it('says what a run cost on the row that ran it', () => {
    view();

    expect(rows()[0]).toHaveTextContent('$0.07');
  });

  it('says the cost of a run is unknown where Spotlight could not read what it used', async () => {
    const user = userEvent.setup();
    const known = trace();

    scores.mockImplementation((runId: string) =>
      runScoresOf(runId, 'task_1', {}),
    );
    render(
      <TraceView
        trace={{
          ...known,
          roots: known.roots.map((run) => ({
            ...run,
            spend: { known: false },
          })),
        }}
        teamId="team_1"
      />,
    );

    expect(rows()[0]).toHaveTextContent('∑?');
    expect(rows()[0]).toHaveTextContent('cost unknown');
    expect(rows()[0]).not.toHaveTextContent('$');

    await user.click(screen.getByRole('button', { name: 'Implementation' }));

    expect(screen.getByText('Cost')).toBeInTheDocument();
    expect(screen.getByText('Unknown')).toBeInTheDocument();
  });

  it('marks what failed', () => {
    view();

    expect(screen.getByRole('button', { name: 'npm test' })).toHaveClass(
      'text-destructive',
    );
  });

  it('shows what a step reached and what came back when it is picked', async () => {
    const user = userEvent.setup();
    view();

    await user.click(screen.getByRole('button', { name: 'npm test' }));

    expect(
      screen.getByText('sh: vitest: command not found'),
    ).toBeInTheDocument();
  });

  it('shows which model answered, where the harness said so', async () => {
    const user = userEvent.setup();
    view();

    await user.click(screen.getByRole('button', { name: 'llm_request' }));

    expect(screen.getByText('Model')).toBeInTheDocument();
    expect(screen.getByText('claude-opus-5')).toBeInTheDocument();
    expect(screen.queryByText('gen_ai.request.model')).not.toBeInTheDocument();
  });

  it('lists the rest of what a harness reported about itself', async () => {
    const user = userEvent.setup();
    view();

    await user.click(screen.getByRole('button', { name: 'llm_request' }));

    expect(screen.getByText('gen_ai.request.temperature')).toBeInTheDocument();
    expect(screen.getByText('"0.7"')).toBeInTheDocument();
  });

  it('shows the message, where the row shows only the step kind', async () => {
    const user = userEvent.setup();
    view();

    await user.click(screen.getByRole('button', { name: 'Message' }));

    expect(
      screen.getByText('vitest is missing from the image'),
    ).toBeInTheDocument();
  });

  it('puts a picked row down again when the click lands away from it', async () => {
    const user = userEvent.setup();
    view();

    await user.click(screen.getByRole('button', { name: 'npm test' }));
    expect(
      screen.getByText('sh: vitest: command not found'),
    ).toBeInTheDocument();

    await user.click(document.body);

    await waitForElementToBeRemoved(() =>
      screen.queryByText('sh: vitest: command not found'),
    );
  });

  it('closes the details from their own close button', async () => {
    const user = userEvent.setup();
    view();

    await user.click(screen.getByRole('button', { name: 'npm test' }));
    expect(
      screen.getByText('sh: vitest: command not found'),
    ).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Close the details' }));

    await waitForElementToBeRemoved(() =>
      screen.queryByText('sh: vitest: command not found'),
    );
    expect(
      screen.queryByRole('button', { name: 'Close the details' }),
    ).not.toBeInTheDocument();
  });

  it('closes the details on Escape', async () => {
    const user = userEvent.setup();
    view();

    await user.click(screen.getByRole('button', { name: 'npm test' }));
    expect(
      screen.getByText('sh: vitest: command not found'),
    ).toBeInTheDocument();

    await user.keyboard('{Escape}');

    await waitForElementToBeRemoved(() =>
      screen.queryByText('sh: vitest: command not found'),
    );
  });

  it('marks the judge’s verdict on the row of the run it judged', () => {
    view();

    expect(rows()[0]).toHaveTextContent('Judged');
    expect(rows()[0]).toHaveTextContent('Failed by the judge');
    expect(
      rows()[0].querySelector('[data-slot="trace-run-disagrees"]'),
    ).not.toBeInTheDocument();
  });

  it('marks what people said of the run in place of the judge’s verdict', () => {
    view({ labelFrom: 'accepted', agrees: false });

    expect(rows()[0]).toHaveTextContent('People');
    expect(rows()[0]).toHaveTextContent('Accepted');
    expect(rows()[0]).not.toHaveTextContent('Failed by the judge');
    expect(
      within(rows()[0]).getByRole('img', {
        name: 'The judge disagrees with people',
      }),
    ).toBeInTheDocument();
  });

  it('says why the judge decided so when the run is picked', async () => {
    view();

    await userEvent.click(
      screen.getByRole('button', { name: 'Implementation' }),
    );

    expect(
      within(
        screen.getByRole('list', {
          name: 'The judge’s reasons on claim 1',
        }),
      ).getByText('The change retries a 410 Gone like any other failure.'),
    ).toBeVisible();
  });

  describe('citations in the run’s verdicts', () => {
    const RETRY = '/workspace/worker/services/retry.ts';

    const edit = (id: string, name: string, place: number, at: number) =>
      node({
        id,
        name,
        place,
        startedAt: iso(at),
        step: step({
          tool: 'edit',
          text: name,
          startedAt: iso(at),
          change: { path: RETRY, before: 'a\n', after: `${name}\n` },
        }),
      });

    const cited = (steps: TraceNodeResponseDto[]): Trace => ({
      startedAt: iso(0),
      ms: 60_000,
      rows: 2 + steps.length,
      errors: 0,
      roots: [
        node({
          id: 'run:run_1',
          name: 'Implementation',
          kind: 'run',
          ms: 60_000,
          children: [
            node({
              id: 'run_1:turn',
              name: 'Turn · claude-code',
              kind: 'phase',
              startedAt: iso(12_000),
              ms: 38_000,
              children: steps,
            }),
          ],
        }),
      ],
    });

    const STEPS = [
      edit('run_1:step:0', 'Edited retry.ts', 2, 20_000),
      edit('span:s4', 'Edited retry.ts again', 4, 30_000),
      edit('run_1:step:1', 'Edited retry.ts first', 0, 10_000),
    ];

    const pickRun = async () => {
      await userEvent.click(
        screen.getByRole('button', { name: 'Implementation' }),
      );
    };

    it('picks the cited step’s row, opening the row it is folded under, and shows its details', async () => {
      render(<TraceView trace={cited(STEPS)} teamId="team_1" />);
      await userEvent.click(
        screen.getByRole('button', { name: 'Collapse Turn · claude-code' }),
      );
      expect(
        screen.queryByRole('button', { name: 'Edited retry.ts' }),
      ).not.toBeInTheDocument();
      await pickRun();

      await userEvent.click(screen.getByRole('button', { name: 'read step' }));

      expect(
        screen.getByRole('button', { name: 'Collapse Turn · claude-code' }),
      ).toBeInTheDocument();
      expect(
        screen.getByRole('heading', { name: 'Edited retry.ts' }),
      ).toBeInTheDocument();
      expect(
        screen.queryByRole('heading', { name: 'Implementation' }),
      ).not.toBeInTheDocument();
    });

    it('picks the last step of the run that changed the cited file', async () => {
      render(<TraceView trace={cited(STEPS)} teamId="team_1" />);
      await pickRun();

      await userEvent.click(screen.getByRole('button', { name: 'retry.ts:1' }));

      expect(
        screen.getByRole('heading', { name: 'Edited retry.ts again' }),
      ).toBeInTheDocument();
    });

    it('greys out a step no row has the place of, and a file no step changed', async () => {
      render(<TraceView trace={cited([])} teamId="team_1" />);
      await pickRun();

      expect(screen.getByRole('button', { name: 'read step' })).toHaveAttribute(
        'aria-disabled',
        'true',
      );
      expect(
        screen.getByRole('button', { name: 'retry.ts:1' }),
      ).toHaveAccessibleDescription(
        'The file is no longer in the run’s changes.',
      );
    });
  });

  describe('network', () => {
    const blocked = (): Trace => ({
      startedAt: iso(0),
      ms: 60_000,
      rows: 3,
      errors: 1,
      roots: [
        node({
          id: 'run:run_1',
          name: 'Implementation',
          kind: 'run',
          ms: 60_000,
          egressEnforcement: 'not-enforced',
          children: [
            node({
              id: 'run_1:step:0',
              name: 'npm test',
              startedAt: iso(20_000),
              ms: 5_000,
              children: [
                node({
                  id: 'run_1:connection:0',
                  name: 'paste.example.net',
                  kind: 'connection',
                  category: 'failed',
                  startedAt: iso(21_000),
                  ms: 1_000,
                  connection: {
                    host: 'paste.example.net',
                    port: 443,
                    outcome: 'blocked',
                    status: null,
                    reason: 'not-allowed',
                    error: 'blocked',
                    count: 3,
                  },
                }),
                node({
                  id: 'run_1:connection:1',
                  name: 'mcp.linear.app',
                  kind: 'connection',
                  category: 'failed',
                  startedAt: iso(22_000),
                  ms: 200,
                  connection: {
                    host: 'mcp.linear.app',
                    port: 443,
                    outcome: 'injected',
                    status: 401,
                    reason: null,
                    error: 'auth-failed',
                    count: 1,
                  },
                }),
              ],
            }),
          ],
        }),
      ],
    });

    const viewNetwork = () => {
      scores.mockReturnValue(undefined);
      return render(<TraceView trace={blocked()} teamId="team_1" />);
    };

    it('draws a connection with an error under its step as a failure, with its count', () => {
      viewNetwork();

      const [, , paste, linear] = rows();
      expect(paste).toHaveTextContent('paste.example.net×3');
      expect(
        screen.getByRole('button', { name: 'paste.example.net' }),
      ).toHaveClass('text-destructive');
      expect(linear).toHaveTextContent('mcp.linear.app');
      expect(linear).not.toHaveTextContent('×');
    });

    it('marks the run row when egress was not enforced', () => {
      viewNetwork();

      expect(rows()[0]).toHaveTextContent('Egress not enforced');
    });

    it('gives the cause of a connection error when it is picked', async () => {
      const user = userEvent.setup();
      viewNetwork();

      await user.click(screen.getByRole('button', { name: 'mcp.linear.app' }));

      expect(screen.getByText('Cause')).toBeInTheDocument();
      expect(
        screen.getByText(/did not accept the request\. Status: 401/),
      ).toBeInTheDocument();
    });
  });

  it('collapses a row', async () => {
    const user = userEvent.setup();
    view();

    await user.click(
      screen.getByRole('button', { name: 'Collapse Turn · claude-code' }),
    );

    expect(rows().map((row) => row.textContent)).toEqual([
      expect.stringContaining('Implementation'),
      expect.stringContaining('Prepare'),
      expect.stringContaining('prepare'),
      expect.stringContaining('Turn · claude-code'),
      expect.stringContaining('Publish'),
    ]);
  });
});
