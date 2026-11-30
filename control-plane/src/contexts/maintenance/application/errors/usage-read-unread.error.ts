const percentOf = (share: number): string => `${Math.round(share * 100)}%`;

export class UsageReadUnreadError extends Error {
  constructor(input: {
    readonly detector: string;
    readonly lineId: string;
    readonly stationId: string;
    readonly counts: { readonly attempts: number; readonly unread: number };
    readonly mostUnread: number;
  }) {
    const { attempts, unread } = input.counts;

    super(
      `The ${input.detector} read of line ${input.lineId} at station ${input.stationId} could not read ${unread} of ${attempts} run attempts (${percentOf(unread / attempts)}), more than the ${percentOf(input.mostUnread)} it allows, so it measures nothing there`,
    );
    this.name = 'UsageReadUnreadError';
  }
}
