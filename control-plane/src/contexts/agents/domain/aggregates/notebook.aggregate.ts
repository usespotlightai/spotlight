import { NotebookRevised } from '@agents/domain/events/notebook-revised.event';
import { NotebookChangedError } from '@agents/domain/exceptions/notebook-changed.error';
import type { NotebookAuthor } from '@agents/domain/value-objects/notebook-author.vo';
import type { NotebookBody } from '@agents/domain/value-objects/notebook-body.vo';
import { EventRecorder } from '@shared-kernel/domain/event-recorder';
import type { AgentId } from '@shared-kernel/domain/value-objects/agent-id.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';

export interface NotebookRevision {
  readonly number: number;
  readonly body: NotebookBody;
  readonly by: NotebookAuthor;
  readonly at: Date;
}

interface Props {
  readonly agentId: AgentId;
  readonly workspaceId: WorkspaceId;
  // Null before the first one.
  readonly newest: NotebookRevision | null;
}

/** What an agent wrote down for itself. It keeps every revision, so its version is the number of the newest. */
export class Notebook extends EventRecorder {
  private constructor(
    private readonly props: Props,
    readonly isDeleted = false,
  ) {
    super();
  }

  static start(agentId: AgentId, workspaceId: WorkspaceId): Notebook {
    return new Notebook({ agentId, workspaceId, newest: null });
  }

  static rehydrate(props: Props): Notebook {
    return new Notebook(props);
  }

  /** Writes the next revision for an author who has read the newest one. */
  revise(written: {
    base: number;
    body: NotebookBody;
    by: NotebookAuthor;
    at: Date;
  }): Notebook {
    if (written.base !== this.version) {
      throw new NotebookChangedError(this.version);
    }

    if (this.newest?.body.equals(written.body)) {
      return this;
    }

    const number = this.version + 1;
    const revised = new Notebook({
      ...this.props,
      newest: { number, body: written.body, by: written.by, at: written.at },
    });

    revised.inheritEvents(this);
    revised.record(
      new NotebookRevised(this.agentId, this.workspaceId, number, written.at),
    );

    return revised;
  }

  /** Its agent is gone, so nobody has to hear of it. */
  delete(): Notebook {
    const gone = new Notebook(this.props, true);

    gone.inheritEvents(this);

    return gone;
  }

  get agentId(): AgentId {
    return this.props.agentId;
  }

  get workspaceId(): WorkspaceId {
    return this.props.workspaceId;
  }

  get newest(): NotebookRevision | null {
    return this.props.newest;
  }

  get version(): number {
    return this.newest?.number ?? 0;
  }
}
