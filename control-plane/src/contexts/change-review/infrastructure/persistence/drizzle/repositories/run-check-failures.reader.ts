import type {
  RunCheckFailure,
  RunCheckFailuresPort,
  RunCheckFailuresRead,
} from '@change-review/application/ports/run-check-failures.port';
import { WHOLE_STEP } from '@change-review/domain/value-objects/stack-check.vo';
import { stackCheck } from '@change-review/infrastructure/persistence/drizzle/schemas/stack-check.schema';
import { Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { sql } from 'drizzle-orm';

interface FailureRow extends Record<string, unknown> {
  readonly run_id: string;
  readonly repository: string | null;
  readonly command: string;
  readonly output: string;
}

const CUT = '… ';

@Injectable()
export class DrizzleRunCheckFailuresReader implements RunCheckFailuresPort {
  constructor(private readonly context: DrizzleContext) {}

  async ofRuns(
    workspaceId: string,
    read: RunCheckFailuresRead,
  ): Promise<readonly RunCheckFailure[]> {
    if (read.runIds.length === 0 || read.perCheck <= 0) {
      return [];
    }

    const whole = sql`${stackCheck.outcome} -> 'whole'`;
    const output = sql`coalesce(${whole} ->> 'output', '')`;
    const tail = read.outputTail - CUT.length;
    const result = await this.context.db.execute<FailureRow>(sql`
      with latest as (
        select distinct on (${stackCheck.runId}, ${stackCheck.repository})
          ${stackCheck.runId} as run_id,
          ${stackCheck.repository} as repository,
          ${stackCheck.command} as command,
          ${stackCheck.stackStartedAt} as started_at,
          ${whole} ->> 'step' as step,
          (${whole} ->> 'passed')::boolean as passed,
          case
            when length(${output}) > ${read.outputTail}
              then ${CUT} || right(${output}, ${tail})
            else ${output}
          end as output
        from ${stackCheck}
        where ${stackCheck.runId} in (${sql.join(
          read.runIds.map((each) => sql`${each}`),
          sql`, `,
        )})
          and ${stackCheck.workspaceId} = ${workspaceId}
          and ${stackCheck.trial} = false
          and ${stackCheck.recheck} = false
          and ${stackCheck.status} = 'checked'
          and ${stackCheck.outcome} ->> 'status' = 'checked'
        order by ${stackCheck.runId}, ${stackCheck.repository},
          ${stackCheck.stackStartedAt} desc, ${stackCheck.stackId} desc
      ), failed as (
        select latest.*,
          row_number() over (
            partition by latest.repository, latest.command
            order by latest.started_at desc, latest.run_id desc
          ) as place
        from latest
        where latest.step = ${WHOLE_STEP} and latest.passed = false
      )
      select run_id, repository, command, output
      from failed
      where place <= ${read.perCheck}
    `);

    return result.rows.map((row) => ({
      runId: row.run_id,
      repository: row.repository,
      command: row.command,
      output: row.output,
    }));
  }
}
