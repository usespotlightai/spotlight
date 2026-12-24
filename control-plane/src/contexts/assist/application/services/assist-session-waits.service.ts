import type { AssistSessionReaderPort } from '@assist/application/ports/assist-session-reader.port';
import type {
  AssistSessionWaitsPort,
  OrderedAssistSessions,
} from '@assist/application/ports/assist-session-waits.port';
import type { RunsPort } from '@assist/application/ports/runs.port';
import type { QueuedWaitFact } from '@runs/application/ports/queued-waits.port';
import { RunId } from '@shared-kernel/domain/value-objects/run-id.vo';

/** Tells the context that ordered sessions why their runs wait, as only assist knows which run works on a session. */
export class AssistSessionWaits implements AssistSessionWaitsPort {
  constructor(
    private readonly sessions: Pick<AssistSessionReaderPort, 'unsettledRunsOf'>,
    private readonly runs: Pick<RunsPort, 'waitsOf'>,
  ) {}

  async waitsOf(
    sessions: OrderedAssistSessions,
  ): Promise<readonly QueuedWaitFact[]> {
    if (sessions.keys.length === 0) {
      return [];
    }

    const runs = await this.sessions.unsettledRunsOf(sessions);

    return runs.length === 0
      ? []
      : this.runs.waitsOf(runs.map((each) => RunId.of(each)));
  }
}
