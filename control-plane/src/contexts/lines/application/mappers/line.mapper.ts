import type { LineDto, StationDto } from '@lines/application/dto/line.dto';
import { StationToolsMapper } from '@lines/application/mappers/station-tools.mapper';
import type {
  LineDetail,
  LineSearchSummary,
  RepositorySummary,
  SearchPolicySummary,
  StationSummary,
} from '@lines/application/ports/line-reader.port';
import type {
  LineSearchPolicy,
  SearchPolicy,
} from '@lines/domain/value-objects/search-policy.vo';
import { InvalidRepositoryError } from '@shared-kernel/domain/exceptions/invalid-repository.error';
import { REFERENCE_QUESTION } from '@shared-kernel/domain/value-objects/judge-criteria.vo';
import { Repository } from '@shared-kernel/domain/value-objects/repository.vo';

export const LineMapper = {
  lineSearchToSummary(policy: LineSearchPolicy): LineSearchSummary {
    return policy.toPrimitives();
  },

  searchToSummary(policy: SearchPolicy | null): SearchPolicySummary | null {
    return (
      policy && {
        enabled: policy.enabled,
        monthlyCeiling: policy.monthlyCeiling?.amount ?? null,
        canaryMonthlyCeiling: policy.canaryMonthlyCeiling?.amount ?? null,
        currency: policy.ceiling.currency,
        ceiling: policy.ceilingSized ? null : policy.ceiling.amount,
        period: policy.period.text,
        onAlert: policy.onAlert,
        cooldown: policy.cooldown.text,
        agent: policy.agent?.toPrimitives() ?? null,
        iterations: policy.iterations,
        repeats: policy.repeats,
        objective: policy.objective,
        requestsPerDay: policy.requestsPerDay,
        catastropheMargin: policy.catastropheMargin,
        gateTasks: policy.gateTasks,
        gateWaitDays: policy.gateWaitDays,
        keep: policy.keep,
      }
    );
  },

  summaryToDto(
    summary: StationSummary,
    skillTools: ReadonlyMap<string, readonly string[]>,
  ): StationDto {
    return {
      id: summary.id,
      key: summary.key,
      name: summary.name,
      position: summary.position,
      color: summary.color,
      description: summary.description,
      harness: summary.harness,
      model: summary.model,
      effort: summary.effort,
      agentPrompt: summary.agentPrompt,
      judge: summary.judge
        ? { ...summary.judge, claims: [...summary.judge.claims] }
        : null,
      referenceQuestion: summary.kind === 'work' ? REFERENCE_QUESTION : null,
      alerts: summary.alerts.map((each) => ({ ...each })),
      search: summary.search && {
        ...summary.search,
        agent: summary.search.agent && { ...summary.search.agent },
      },
      kind: summary.kind,
      skills: summary.skills,
      tools: StationToolsMapper.toDtos(
        summary.tools,
        summary.skills,
        skillTools,
      ),
      passesTo: summary.passesTo,
      ends: summary.ends,
    };
  },

  repositoryToSummary(repository: Repository): RepositorySummary {
    return {
      fullName: repository.value,
      host: repository.host,
      url: repository.url,
    };
  },

  // A stored name that is none is shown as it is, so the people of the team see what to correct and keep their other lines.
  storedRepositoryToSummary(stored: string): RepositorySummary {
    try {
      return LineMapper.repositoryToSummary(Repository.of(stored));
    } catch (error) {
      if (error instanceof InvalidRepositoryError) {
        return { fullName: stored, host: 'github', url: 'https://github.com' };
      }
      throw error;
    }
  },

  detailToDto(
    detail: LineDetail,
    skillTools: ReadonlyMap<string, readonly string[]>,
  ): LineDto {
    return {
      id: detail.id,
      key: detail.key,
      name: detail.name,
      stations: detail.stations.map((each) =>
        LineMapper.summaryToDto(each, skillTools),
      ),
      reactions: detail.reactions.map((each) => ({ ...each })),
      repositories: detail.repositories.map((each) => ({ ...each })),
      source: detail.source ? { ...detail.source } : null,
      defaultAgent: detail.defaultAgent,
      replayCheck: detail.replayCheck ? { ...detail.replayCheck } : null,
      search: { ...detail.search },
    };
  },
};
