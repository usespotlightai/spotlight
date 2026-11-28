import type { RunSpendFacts } from '@runs/application/contracts/run-journal.contract';
import type {
  Trace,
  TraceNode,
} from '@runs/application/contracts/run-trace.contract';
import type {
  TaskTraceDto,
  TraceNodeDto,
  TraceSpendDto,
} from '@work/application/dto/task-trace.dto';
import {
  spanToDto,
  stepToDto,
} from '@work/application/mappers/run-journal.mapper';

const spendToDto = (spend: RunSpendFacts): TraceSpendDto =>
  spend.known
    ? {
        known: true,
        totalCost: spend.totalCost?.amount ?? null,
        meteredCost: spend.meteredCost?.amount ?? null,
        currency: (spend.totalCost ?? spend.meteredCost)?.currency ?? null,
      }
    : { known: false };

const nodeToDto = (node: TraceNode): TraceNodeDto => ({
  id: node.id,
  kind: node.kind,
  name: node.name,
  startedAt: node.from.toISOString(),
  ms: node.to.getTime() - node.from.getTime(),
  category: node.category,
  spend: node.spend && spendToDto(node.spend),
  step: node.step && stepToDto(node.step),
  place: node.place,
  span: node.span && spanToDto(node.span),
  connection: node.connection && {
    host: node.connection.connection.host,
    port: node.connection.connection.port,
    outcome: node.connection.connection.outcome,
    status: node.connection.connection.status,
    reason: node.connection.connection.reason,
    error: node.connection.connection.error,
    count: node.connection.count,
  },
  egressEnforcement: node.egressEnforcement,
  children: node.children.map(nodeToDto),
});

export const TaskTraceMapper = {
  toDto(trace: Trace): TaskTraceDto {
    return {
      startedAt: trace.from?.toISOString() ?? null,
      ms:
        trace.from && trace.to ? trace.to.getTime() - trace.from.getTime() : 0,
      rows: trace.rows,
      errors: trace.errors,
      roots: trace.roots.map(nodeToDto),
    };
  },
};
