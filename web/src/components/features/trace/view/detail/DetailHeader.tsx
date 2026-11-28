import type { ReactNode } from 'react';

import { DetailProperty } from '@/components/features/trace/view/detail/DetailProperty';
import { contentsOf, reported } from '@/lib/detail';
import {
  counted,
  formatShortDuration,
  shortTimeOf,
  spentOn,
} from '@/lib/inbox';
import { nonEmpty } from '@/lib/non-empty';
import { ERROR_LABELS, REASON_LABELS } from '@/lib/run-network';
import type { TraceNode } from '@/lib/trace';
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

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-start gap-2">
        <h2
          className={cn(
            'min-w-0 flex-1 break-words font-medium text-sm leading-5',
            node.category === 'failed' ? 'text-destructive' : 'text-foreground',
          )}
        >
          {node.name}
        </h2>
        {action}
      </div>

      <dl className="flex flex-col">
        <DetailProperty name="Started">
          {shortTimeOf(node.startedAt)}
        </DetailProperty>
        <DetailProperty name="Duration">
          {formatShortDuration(node.ms)}
        </DetailProperty>

        {nonEmpty(node.step?.status) && (
          <DetailProperty name="Status" failed={node.step.status === 'failed'}>
            {node.step.status}
          </DetailProperty>
        )}
        {nonEmpty(node.step?.tool) && (
          <DetailProperty name="Tool">{node.step.tool}</DetailProperty>
        )}
        {node.connection?.error && (
          <DetailProperty name="Error" failed>
            {ERROR_LABELS[node.connection.error]}
          </DetailProperty>
        )}
        {typeof node.connection?.status === 'number' && (
          <DetailProperty name="Status" failed>
            {node.connection.status}
          </DetailProperty>
        )}
        {node.connection?.reason && (
          <DetailProperty name="Reason">
            {REASON_LABELS[node.connection.reason]}
          </DetailProperty>
        )}
        {node.connection && node.connection.count > 1 && (
          <DetailProperty name="Count">{node.connection.count}</DetailProperty>
        )}
        {nonEmpty(model) && (
          <DetailProperty name="Model">{model}</DetailProperty>
        )}
        {nonEmpty(tokens) && (
          <DetailProperty name="Tokens">{tokens}</DetailProperty>
        )}
        {node.spend?.known === false && (
          <DetailProperty name="Cost">Unknown</DetailProperty>
        )}
        {node.spend?.known && node.spend.totalCost !== null && (
          <DetailProperty name="Cost">
            {spentOn(node.spend.totalCost)}
          </DetailProperty>
        )}
        {node.spend?.known &&
          node.spend.meteredCost !== null &&
          node.spend.meteredCost > 0 && (
            <DetailProperty name="Tool models">
              {spentOn(node.spend.meteredCost)}
            </DetailProperty>
          )}
        {contents.rows > 0 && (
          <DetailProperty name="Rows">{contents.rows}</DetailProperty>
        )}
        {contents.errors > 0 && (
          <DetailProperty name="Errors" failed>
            {contents.errors}
          </DetailProperty>
        )}
      </dl>
    </div>
  );
}
