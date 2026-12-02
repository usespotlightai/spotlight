import {
  UsageFinding,
  type UsageFindingParts,
} from '@maintenance/domain/value-objects/usage-finding.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { describe, expect, it } from 'vitest';

const NOW = new Date('2026-12-01T00:00:00Z');

const WRAPPED = '<tool_use_error>Error: No such tool available: bash. Tool …';

const partsOf = (summary: string): UsageFindingParts => ({
  detector: 'failing-tool-call',
  stationId: StationId.of('station_build'),
  subject: JSON.stringify(['bash', null, WRAPPED]),
  summary,
  proposal: null,
  measure: { value: 6, threshold: 3, unit: 'tasks', currency: null },
  runs: 6,
  tasks: 6,
  from: NOW,
  to: NOW,
  agentFingerprint: null,
  facts: [
    { label: 'Tool', value: 'bash' },
    { label: 'Error', value: WRAPPED },
  ],
  examples: [],
  namedTasks: [],
});

describe('a usage finding a detector makes', () => {
  it('leaves the harness wrapper out of its summary and facts', () => {
    const finding = UsageFinding.found(
      partsOf(
        `Implementation runs fail bash on 6 tasks in 14 days: ${WRAPPED}`,
      ),
    );

    expect(finding.summary).toBe(
      'Implementation runs fail bash on 6 tasks in 14 days: Error: No such tool available: bash. Tool …',
    );
    expect(finding.facts).toEqual([
      { label: 'Tool', value: 'bash' },
      { label: 'Error', value: 'Error: No such tool available: bash. Tool …' },
    ]);
  });

  it('drops a fact that held only the wrapper, and still makes the finding', () => {
    const finding = UsageFinding.found({
      ...partsOf('Runs fail bash'),
      facts: [
        { label: 'Tool', value: 'bash' },
        { label: 'Error', value: '<tool_use_error></tool_use_error>' },
      ],
    });

    expect(finding.facts).toEqual([{ label: 'Tool', value: 'bash' }]);
  });

  it('keeps its subject, which keys the pattern, as the tool gave it', () => {
    const finding = UsageFinding.found(partsOf(`Runs fail bash: ${WRAPPED}`));

    expect(finding.subject).toContain('<tool_use_error>');
  });

  it('keeps other markup the tool wrote', () => {
    const finding = UsageFinding.found(
      partsOf('Runs fail tsc: Type Array<string> is not assignable'),
    );

    expect(finding.summary).toBe(
      'Runs fail tsc: Type Array<string> is not assignable',
    );
  });
});
