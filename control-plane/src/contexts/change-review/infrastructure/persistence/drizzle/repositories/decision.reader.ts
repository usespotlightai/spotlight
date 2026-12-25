import type {
  DecisionDto,
  MergedDecisionsDto,
  TaskDecisionsDto,
} from '@change-review/application/dto/decision.dto';
import { ranked } from '@change-review/application/mappers/ranked-decisions';
import type {
  DecisionReaderPort,
  MergedSought,
} from '@change-review/application/ports/decision-reader.port';
import { WorkingCopyPath } from '@change-review/domain/value-objects/working-copy-path.vo';
import type {
  DecisionSetRow,
  MergeRow,
} from '@change-review/infrastructure/persistence/drizzle/repositories/decision-set.rows';
import {
  decision,
  decisionDispute,
  decisionSet,
  decisionSetMerge,
} from '@change-review/infrastructure/persistence/drizzle/schemas/decision.schema';
import { Injectable } from '@nestjs/common';
import { DrizzleContext } from '@platform/persistence/drizzle/drizzle.context';
import { firstOf } from '@shared-kernel/domain/item-at';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';
import type { TaskId } from '@shared-kernel/domain/value-objects/task-id.vo';
import {
  and,
  asc,
  desc,
  eq,
  gte,
  inArray,
  lte,
  type SQL,
  sql,
} from 'drizzle-orm';

type DecisionRow = typeof decision.$inferSelect;
type DisputeRow = typeof decisionDispute.$inferSelect;

const escaped = (path: string): string => path.replace(/[\\%_]/g, '\\$&');

const lies = (path: string, within: readonly WorkingCopyPath[]): boolean =>
  within.length === 0 || within.some((each) => each.covers(path));

// The opposite of `Decision.withdrawn` in the domain, which owns the rule.
const standing = sql`${decision.withdrawnWith} = '[]'::jsonb`;

const shipped = (within: readonly WorkingCopyPath[]): SQL =>
  sql`exists (
    select 1 from ${decision}, jsonb_array_elements_text(${decision.paths}) as touched(path)
    where ${decision.setId} = ${decisionSetMerge.setId}
    and ${standing}
    and starts_with(lower(touched.path), lower(split_part(${decisionSetMerge.repository}, '/', 2)) || '/')
    ${
      within.length > 0
        ? sql`and (${sql.join(
            within.map(
              (each) =>
                sql`touched.path = ${each.value} or touched.path like ${`${escaped(each.value)}/%`}`,
            ),
            sql` or `,
          )})`
        : sql``
    }
  )`;

const toMerge = (row: MergeRow) => ({
  repository: row.repository,
  commit: row.commit,
  at: row.mergedAt,
});

const toDecision = (
  row: DecisionRow,
  disputes: readonly DisputeRow[],
): DecisionDto => ({
  id: row.id,
  kind: row.kind,
  title: row.title,
  why: row.why,
  alternatives: row.alternatives,
  paths: row.paths.filter((each) => WorkingCopyPath.parsed(each) !== null),
  runId: row.runId,
  journalSteps: row.journalSteps,
  disputes: disputes
    .filter(
      (dispute) =>
        dispute.decisionId === row.id &&
        WorkingCopyPath.parsed(dispute.path) !== null,
    )
    .map((dispute) => ({
      id: dispute.id,
      path: dispute.path,
      by: dispute.disputedById,
      byName: null,
      reason: dispute.reason,
      at: dispute.at,
    })),
});

const decisionsIn = (
  set: DecisionSetRow,
  decisions: readonly DecisionRow[],
  disputes: readonly DisputeRow[],
  included: (row: DecisionRow) => boolean = () => true,
): DecisionDto[] =>
  ranked(
    decisions
      .filter((each) => each.setId === set.id && included(each))
      .map((each) => toDecision(each, disputes)),
  );

@Injectable()
export class DrizzleDecisionReader implements DecisionReaderPort {
  constructor(private readonly context: DrizzleContext) {}

  async ofTask(taskId: TaskId): Promise<TaskDecisionsDto | null> {
    const set = firstOf(
      await this.context.db
        .select()
        .from(decisionSet)
        .where(eq(decisionSet.taskId, taskId.value))
        .limit(1),
    );

    if (!set) {
      return null;
    }

    const { decisions, disputes } = await this.decisionRowsOf([set.id]);
    const merges = await this.context.db
      .select()
      .from(decisionSetMerge)
      .where(eq(decisionSetMerge.setId, set.id))
      .orderBy(asc(decisionSetMerge.mergedAt));

    // As before any run recorded one.
    if (decisions.length === 0 && merges.length === 0) {
      return null;
    }

    return {
      status: set.status,
      merges: merges.map(toMerge),
      decisions: decisionsIn(set, decisions, disputes),
    };
  }

  async merged(sought: MergedSought): Promise<MergedDecisionsDto[]> {
    const merges = await this.context.db
      .select({ set: decisionSet, merge: decisionSetMerge })
      .from(decisionSetMerge)
      .innerJoin(decisionSet, eq(decisionSet.id, decisionSetMerge.setId))
      .where(
        and(
          eq(decisionSet.workspaceId, sought.workspaceId.value),
          sought.repository
            ? eq(decisionSetMerge.repository, sought.repository.value)
            : undefined,
          sought.since
            ? gte(decisionSetMerge.mergedAt, sought.since)
            : undefined,
          sought.until
            ? lte(decisionSetMerge.mergedAt, sought.until)
            : undefined,
          shipped(sought.within),
        ),
      )
      .orderBy(desc(decisionSetMerge.mergedAt))
      .limit(sought.max);

    const { decisions, disputes } = await this.decisionRowsOf([
      ...new Set(merges.map((each) => each.set.id)),
    ]);

    return merges.flatMap(({ set, merge }) => {
      const repository = Repository.of(merge.repository);
      const matching = decisionsIn(set, decisions, disputes, (each) =>
        each.paths.some(
          (path) =>
            WorkingCopyPath.parsed(path)?.isWithin(repository) &&
            lies(path, sought.within),
        ),
      );

      return matching.length > 0
        ? [
            {
              taskId: set.taskId,
              repository: merge.repository,
              commit: merge.commit,
              mergedAt: merge.mergedAt,
              decisions: matching,
            },
          ]
        : [];
    });
  }

  private async decisionRowsOf(setIds: readonly string[]): Promise<{
    decisions: DecisionRow[];
    disputes: DisputeRow[];
  }> {
    if (setIds.length === 0) {
      return { decisions: [], disputes: [] };
    }

    const decisions = await this.context.db
      .select()
      .from(decision)
      .where(and(inArray(decision.setId, [...setIds]), standing))
      .orderBy(asc(decision.position));
    const disputes =
      decisions.length > 0
        ? await this.context.db
            .select()
            .from(decisionDispute)
            .where(
              inArray(
                decisionDispute.decisionId,
                decisions.map((each) => each.id),
              ),
            )
            .orderBy(asc(decisionDispute.at))
        : [];

    return { decisions, disputes };
  }
}
