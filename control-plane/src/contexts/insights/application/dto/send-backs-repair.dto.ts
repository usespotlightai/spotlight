export interface RepairedSendBackDto {
  readonly taskId: string;
  readonly at: Date;
  readonly from: readonly string[];
  readonly to: string;
}

export interface SendBacksRepairDto {
  readonly read: number;
  readonly corrected: readonly RepairedSendBackDto[];
  readonly unclear: readonly RepairedSendBackDto[];
  readonly next: string | null;
}
