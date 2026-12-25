export type DeliveryReceipt =
  | { readonly kind: 'refused' }
  // Signed, so its sender is told why.
  | { readonly kind: 'too-large'; readonly mostBytes: number }
  | { readonly kind: 'answered'; readonly body: string }
  | { readonly kind: 'accepted' };
