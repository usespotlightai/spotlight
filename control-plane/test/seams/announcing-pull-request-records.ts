import type { PullRequestRecord } from '@insights/domain/aggregates/pull-request-record.aggregate';
import { PullRequestRecordsInMemory } from '@insights/pull-requests.fake-spec';
import type { DomainEvent } from '@shared-kernel/domain/events/domain-event';

// The pull request records of Insights, and what was announced of them.
export class AnnouncingRecords extends PullRequestRecordsInMemory {
  readonly announced: DomainEvent[] = [];

  override async add(record: PullRequestRecord): Promise<void> {
    this.announced.push(...record.pullEvents());
    await super.add(record);
  }

  override async save(record: PullRequestRecord): Promise<void> {
    this.announced.push(...record.pullEvents());
    await super.save(record);
  }

  saidOf(kind: string): number {
    return this.announced.filter((each) => each.kind === kind).length;
  }
}
