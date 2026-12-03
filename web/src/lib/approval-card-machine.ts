export type ApprovalCard =
  | { readonly mode: 'viewing' }
  | {
      readonly mode: 'editing';
      readonly edits: Readonly<Record<string, string>>;
    }
  | { readonly mode: 'dismissing'; readonly reason: string };

export type ApprovalMode = ApprovalCard['mode'];

export type ApprovalCardEvent =
  | { readonly type: 'edit' }
  | { readonly type: 'dismiss' }
  | { readonly type: 'cancel' }
  | { readonly type: 'decided' }
  | { readonly type: 'changed'; readonly name: string; readonly value: string }
  | { readonly type: 'reasoned'; readonly reason: string };

export const VIEWING: ApprovalCard = { mode: 'viewing' };

export const approvalCardMachine = (
  card: ApprovalCard,
  event: ApprovalCardEvent,
): ApprovalCard => {
  if (event.type === 'decided') {
    return card.mode === 'viewing' ? card : VIEWING;
  }

  switch (card.mode) {
    case 'viewing':
      if (event.type === 'edit') {
        return { mode: 'editing', edits: {} };
      }
      return event.type === 'dismiss'
        ? { mode: 'dismissing', reason: '' }
        : card;
    case 'editing':
      if (event.type === 'changed') {
        return {
          mode: 'editing',
          edits: { ...card.edits, [event.name]: event.value },
        };
      }
      return event.type === 'cancel' ? VIEWING : card;
    case 'dismissing':
      if (event.type === 'reasoned') {
        return { mode: 'dismissing', reason: event.reason };
      }
      return event.type === 'cancel' ? VIEWING : card;
  }
};

export const editsOf = (card: ApprovalCard): Readonly<Record<string, string>> =>
  card.mode === 'editing' ? card.edits : {};
