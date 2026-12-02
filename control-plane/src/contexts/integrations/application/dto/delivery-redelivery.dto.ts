export interface DeliveryRedeliveryDto {
  // How many deliveries Spotlight queued again.
  readonly queued: number;
  // The redelivery stopped at its limit, and more deliveries may wait.
  readonly truncated: boolean;
}
