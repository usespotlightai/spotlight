import type { ApiSpecViewResponseDto } from '@/lib/api';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';
import { since } from '@/lib/since';

const SPEC_KINDS: Readonly<Record<ApiSpecViewResponseDto['kind'], string>> = {
  openapi: t('common.apiSpec.openAPISpec'),
  graphql: t('common.apiSpec.graphQLSchema'),
  mcp: t('common.apiSpec.mcpServer'),
};

export const toolsCounted = (tools: number): string =>
  t('common.apiSpec.tools', { count: tools });

export const formatReadProblem = ({
  kind,
  problem,
}: ApiSpecViewResponseDto): string | null =>
  nonEmpty(problem)
    ? t('common.apiSpec.problem', {
        spec: SPEC_KINDS[kind],
        problem,
      })
    : null;

export const formatToolsRead = ({
  kind,
  tools,
  readAt,
}: ApiSpecViewResponseDto): string =>
  t('common.apiSpec.toolsRead', {
    count: tools,
    spec: SPEC_KINDS[kind],
    readAt: since(readAt),
  });
