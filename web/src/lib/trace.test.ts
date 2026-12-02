import { describe, expect, it } from 'vitest';

import type { TraceNodeResponseDto } from '@/lib/api';
import {
  laidOut,
  rawNameOf,
  rowsOf,
  runCostOf,
  type Trace,
  traceLabelOf,
} from '@/lib/trace';

const AT = Date.UTC(2026, 7, 29, 12, 0, 0);
const iso = (ms: number) => new Date(AT + ms).toISOString();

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
  rows: 4,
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
          children: [
            node({
              id: 'run_1:step:0',
              name: 'npm test',
              startedAt: iso(20_000),
              step: {
                kind: 'tool',
                text: 'npm test',
                status: 'completed',
                tool: 'execute',
                detail: null,
                ms: 1_000,
                startedAt: iso(20_000),
                locations: [],
                input: null,
                output: null,
                change: null,
              },
            }),
            node({
              id: 'run_1:step:1',
              name: 'Edit',
              startedAt: iso(30_000),
              step: {
                kind: 'tool',
                text: 'Edit',
                status: 'completed',
                tool: 'edit',
                detail: null,
                ms: 1_000,
                startedAt: iso(30_000),
                locations: [{ path: 'src/queue.ts', line: 12 }],
                input: null,
                output: null,
                change: null,
              },
            }),
          ],
        }),
      ],
    }),
  ],
});

describe('rowsOf', () => {
  it('draws the tree deepest last, saying how deep each row is', () => {
    expect(
      rowsOf(trace().roots, new Set()).map((row) => [row.node.name, row.depth]),
    ).toEqual([
      ['Implementation', 0],
      ['Turn · claude-code', 1],
      ['npm test', 2],
      ['Edit', 2],
    ]);
  });

  it('hides what a closed row contains, and says how much', () => {
    const rows = rowsOf(trace().roots, new Set(['run:run_1']));

    expect(rows).toHaveLength(1);
    expect(rows[0]?.children).toBe(1);
  });

  it('hides only what sits under the row that is closed', () => {
    const rows = rowsOf(trace().roots, new Set(['run_1:turn']));

    expect(rows.map((row) => row.node.name)).toEqual([
      'Implementation',
      'Turn · claude-code',
    ]);
  });
});

describe('laidOut', () => {
  it('places a bar where it belongs in the whole', () => {
    const tree = trace();
    const turn = tree.roots[0]?.children[0];

    expect(laidOut(turn, tree)).toEqual({
      left: 20,
      width: (38 / 60) * 100,
    });
  });
});

const spanNode = (name: string, raw = `claude_code.${name}`) =>
  node({
    id: `span:${name}`,
    name,
    kind: 'span',
    span: {
      id: name,
      parentId: null,
      name: raw,
      startedAt: iso(0),
      ms: 1_000,
      failed: false,
      attributes: [],
    },
  });

describe('traceLabelOf', () => {
  it.each([
    ['interaction', 'Prompt'],
    ['llm_request', 'Model call'],
    ['tool', 'Tool call'],
    ['blocked_on_user', 'Permission check'],
    ['execution', 'Tool execution'],
    ['some_new_span', 'Some new span'],
  ])('names the span %s as %s, and keeps its own name', (name, label) => {
    const span = spanNode(name);

    expect(traceLabelOf(span)).toBe(label);
    expect(rawNameOf(span)).toBe(`claude_code.${name}`);
  });

  it('names a runner step apart from its phase', () => {
    const prepare = node({
      id: 'step:0',
      name: 'prepare',
      step: {
        kind: 'hook',
        text: 'prepare',
        status: 'ok',
        tool: null,
        detail: null,
        ms: 1_000,
        startedAt: iso(0),
        locations: [],
        input: null,
        output: null,
        change: null,
      },
    });

    expect(traceLabelOf(prepare)).toBe('Prepare the workspace');
    expect(rawNameOf(prepare)).toBe('prepare');
  });

  it('says a shell command is one the agent ran', () => {
    const ran = node({
      id: 'step:1',
      name: 'cd /workspace; npm test',
      step: {
        kind: 'tool',
        text: 'cd /workspace; npm test',
        status: 'ok',
        tool: 'execute',
        detail: null,
        ms: 1_000,
        startedAt: iso(0),
        locations: [],
        input: null,
        output: null,
        change: null,
      },
    });

    expect(traceLabelOf(ran)).toBe('Ran cd /workspace; npm test');
    expect(rawNameOf(ran)).toBeNull();
  });

  it('keeps the names Spotlight gives runs and phases', () => {
    const phase = node({
      id: 'run_1:turn',
      name: 'Turn · claude-code',
      kind: 'phase',
    });

    expect(traceLabelOf(phase)).toBe('Turn · claude-code');
    expect(rawNameOf(phase)).toBeNull();
  });
});

describe('runCostOf', () => {
  it('gives a run’s cost plainly, with no sum sign', () => {
    expect(
      runCostOf({
        known: true,
        totalCost: 0.06,
        meteredCost: null,
        currency: 'USD',
      }),
    ).toBe('$0.06');
    expect(runCostOf({ known: false })).toBe('Cost unknown');
    expect(runCostOf(null)).toBeNull();
  });

  it('names a currency other than dollars, and takes dollars when none is given', () => {
    expect(
      runCostOf({
        known: true,
        totalCost: 0.06,
        meteredCost: null,
        currency: 'EUR',
      }),
    ).toBe('0.06 EUR');
    expect(
      runCostOf({
        known: true,
        totalCost: 0.06,
        meteredCost: null,
        currency: null,
      }),
    ).toBe('$0.06');
  });
});
