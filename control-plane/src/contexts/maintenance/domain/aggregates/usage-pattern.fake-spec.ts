import { Pattern } from '@maintenance/domain/aggregates/pattern.aggregate';
import { PatternId } from '@maintenance/domain/value-objects/pattern-id.vo';
import { UsageFinding } from '@maintenance/domain/value-objects/usage-finding.vo';
import { LineId } from '@shared-kernel/domain/value-objects/line-id.vo';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';
import { StationId } from '@shared-kernel/domain/value-objects/station-id.vo';
import { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';
import { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

// A pattern of failing or repeated calls of one shell command at one station, seen on the given tasks, one run each.
export const aToolCallPattern = (input: {
  id: string;
  detector: 'failing-tool-call' | 'retry-loop';
  command: string;
  tasks: readonly string[];
  at: Date;
  station?: string;
  surfaces?: boolean;
  error?: string;
  // A sentence of the station prompt that asks for it, which makes it a pattern about the station config.
  promptAsks?: string;
  place?: {
    readonly workspaceId: WorkspaceId;
    readonly teamId: TeamId;
    readonly lineId: LineId;
  };
}): Pattern => {
  const station = StationId.of(input.station ?? 'station_glossary');
  const failing = input.detector === 'failing-tool-call';
  const subject = JSON.stringify(
    failing
      ? ['Bash', input.command, input.error ?? 'docs-lint: index busy']
      : ['Bash', input.command],
  );
  const summary = failing
    ? `Glossary runs fail ${input.command} on ${input.tasks.length} tasks in 14 days: docs-lint: index busy`
    : `Glossary runs repeat ${input.command} up to 4 times in a row on ${input.tasks.length} tasks in 14 days`;

  return Pattern.ofFinding({
    id: PatternId.of(input.id),
    ...(input.place ?? {
      workspaceId: WorkspaceId.of('ws_1'),
      teamId: TeamId.of('team_1'),
      lineId: LineId.of('line_1'),
    }),
    finding: UsageFinding.found({
      detector: input.detector,
      stationId: station,
      subject,
      summary,
      proposal: `Fix what makes ${input.command} fail in the runs`,
      measure: {
        value: input.tasks.length,
        threshold: 3,
        unit: 'tasks',
        currency: null,
      },
      runs: input.tasks.length,
      tasks: input.tasks.length,
      from: new Date(input.at.getTime() - 60 * 60_000),
      to: input.at,
      agentFingerprint: null,
      ...(input.promptAsks !== undefined
        ? { configCause: { kind: 'prompt' as const, quote: input.promptAsks } }
        : {}),
      facts: [{ label: 'Command', value: input.command }],
      examples: input.tasks.slice(0, 3).map((task) => ({
        runId: RunId.of(`run_${station.value}_${task}`),
        taskId: TaskId.of(task),
        beganAt: input.at,
        note: failing ? 'Failed, then 5 more steps' : 'Called it 4 times',
        output: failing ? 'docs-lint: index busy' : null,
        steps: [],
      })),
      namedTasks: input.tasks.map((task) => ({
        taskId: TaskId.of(task),
        name: `Glossary: add ${task}`,
      })),
    }),
    now: input.at,
    surfaces: input.surfaces ?? true,
  });
};
