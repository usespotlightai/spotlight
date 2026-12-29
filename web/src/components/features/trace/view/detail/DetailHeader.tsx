import type { ReactNode } from 'react';

import { DetailProperty } from '@/components/features/trace/view/detail/DetailProperty';
import { DetailSpend } from '@/components/features/trace/view/detail/DetailSpend';
import { timeOf } from '@/lib/day';
import { contentsOf, reported } from '@/lib/detail';
import { t } from '@/lib/i18n';
import { counted, formatShortDuration } from '@/lib/inbox';
import { nonEmpty } from '@/lib/non-empty';
import { ERROR_LABELS, REASON_LABELS } from '@/lib/run-network';
import { rawNameOf, type TraceNode, traceLabelOf } from '@/lib/trace';
import { cn } from '@/lib/utils';

const tokensOf = (node: TraceNode): string | null => {
  const all = [
    reported(node, 'gen_ai.usage.input_tokens', 'gen_ai.usage.prompt_tokens'),
    reported(
      node,
      'gen_ai.usage.output_tokens',
      'gen_ai.usage.completion_tokens',
    ),
  ].reduce((sum, each) => sum + (Number(each) || 0), 0);

  return all > 0 ? counted(all) : null;
};

export function DetailHeader({
  node,
  action,
}: {
  node: TraceNode;
  action?: ReactNode;
}) {
  const contents = contentsOf(node);
  const model = reported(node, 'gen_ai.request.model', 'llm.model_name');
  const tokens = tokensOf(node);
  const raw = rawNameOf(node);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-start gap-2">
        <h2
          className={cn(
            'min-w-0 flex-1 break-words font-medium text-sm leading-5',
            node.category === 'failed' ? 'text-destructive' : 'text-foreground',
          )}
        >
          {traceLabelOf(node)}
        </h2>
        {action}
      </div>

      <dl className="flex flex-col">
        {raw !== null && (
          <DetailProperty name={t('trace.detailHeader.reportedAs')}>
            {raw}
          </DetailProperty>
        )}
        <DetailProperty name={t('trace.detailHeader.started')}>
          {timeOf(node.startedAt)}
        </DetailProperty>
        <DetailProperty name={t('trace.detailHeader.duration')}>
          {formatShortDuration(node.ms)}
        </DetailProperty>

        {nonEmpty(node.step?.status) && (
          <DetailProperty
            name={t('trace.detailHeader.status')}
            failed={node.step.status === 'failed'}
          >
            {node.step.status}
          </DetailProperty>
        )}
        {nonEmpty(node.step?.tool) && (
          <DetailProperty name={t('trace.detailHeader.tool')}>
            {node.step.tool}
          </DetailProperty>
        )}
        {node.connection?.error && (
          <DetailProperty name={t('trace.detailHeader.error')} failed>
            {ERROR_LABELS[node.connection.error]}
          </DetailProperty>
        )}
        {typeof node.connection?.status === 'number' && (
          <DetailProperty name={t('trace.detailHeader.status')} failed>
            {node.connection.status}
          </DetailProperty>
        )}
        {node.connection?.reason && (
          <DetailProperty name={t('trace.detailHeader.reason')}>
            {REASON_LABELS[node.connection.reason]}
          </DetailProperty>
        )}
        {node.connection && node.connection.count > 1 && (
          <DetailProperty name={t('trace.detailHeader.count')}>
            {node.connection.count}
          </DetailProperty>
        )}
        {nonEmpty(model) && (
          <DetailProperty name={t('trace.detailHeader.model')}>
            {model}
          </DetailProperty>
        )}
        {nonEmpty(tokens) && (
          <DetailProperty name={t('trace.detailHeader.tokens')}>
            {tokens}
          </DetailProperty>
        )}
        <DetailSpend spend={node.spend} />
        {contents.rows > 0 && (
          <DetailProperty name={t('trace.detailHeader.rows')}>
            {contents.rows}
          </DetailProperty>
        )}
        {contents.errors > 0 && (
          <DetailProperty name={t('trace.detailHeader.errors')} failed>
            {contents.errors}
          </DetailProperty>
        )}
      </dl>
    </div>
  );
}
