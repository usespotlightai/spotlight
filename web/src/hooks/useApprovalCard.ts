import { type ActionDispatch, useEffect, useReducer } from 'react';

import type { Approval } from '@/lib/approval';
import {
  type ApprovalCard,
  type ApprovalCardEvent,
  approvalCardMachine,
  VIEWING,
} from '@/lib/approval-card-machine';

export function useApprovalCard(
  status: Approval['status'],
  decidable: boolean,
): [ApprovalCard, ActionDispatch<[ApprovalCardEvent]>] {
  const [card, dispatch] = useReducer(approvalCardMachine, VIEWING);
  const open = status === 'pending' && decidable;

  useEffect(() => {
    if (!open) {
      dispatch({ type: 'decided' });
    }
  }, [open]);

  return [open ? card : VIEWING, dispatch];
}
