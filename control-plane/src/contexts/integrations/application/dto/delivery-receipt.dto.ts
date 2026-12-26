export type DeliveryReceipt =
  | { readonly kind: 'refused' }
  // The next two are signed, so their sender is told why.
  | { readonly kind: 'too-large'; readonly mostBytes: number }
  | { readonly kind: 'unreadable'; readonly reason: string }
  | { readonly kind: 'answered'; readonly body: string }
  | { readonly kind: 'accepted' };
