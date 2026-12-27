import type { HappeningName } from '@integrations/domain/value-objects/happening-name.vo';
import type { WorkspaceId } from '@shared-kernel/domain/value-objects/workspace-id.vo';
import type { Happened } from '@work/application/contracts/happenings.contract';

export type WebhookHeaders = Readonly<
  Record<string, string | string[] | undefined>
>;

export interface Delivered {
  readonly headers: WebhookHeaders;
  readonly body: unknown;
  // Exact bytes as received: signatures are computed over these.
  readonly raw: Uint8Array | null;
}

/** A delivery that anyone can have sent. Its body is read only once it is known who did, or where telling needs it. */
export interface UnverifiedDelivery {
  readonly headers: WebhookHeaders;
  readonly raw: Uint8Array | null;

  /** Told from the text of the body, without reading it. It says no where it cannot tell. */
  hasMoreValuesThan(most: number): boolean;

  /** Throws a DeliveryUnreadableError where the body is not what its content type says. */
  read(): unknown;
}

export interface HappeningDeclaration {
  readonly happening: HappeningName;
  readonly label: string;
  readonly summary: string;
  readonly answers: boolean;
}

export interface UnansweredExpression {
  readonly location: string;
  readonly reason: string;
}

export interface WebhookReading {
  readonly happenings: readonly Happened[];
  readonly unread: number;
  /** The expressions that had no answer because of their time or size, and why. */
  readonly unanswered: readonly UnansweredExpression[];
}

export interface WebhookProviderPort {
  readonly key: string;

  readonly happenings: readonly HappeningDeclaration[];

  verifies(delivery: UnverifiedDelivery): Promise<boolean>;

  delivery(delivered: Delivered): string;

  routes(delivered: Delivered): Promise<WorkspaceId | null>;

  received?(delivered: Delivered): Promise<void>;

  read(delivered: Delivered): Promise<WebhookReading>;

  answer?(delivered: Delivered): string | null;

  // Whether nobody ever reads the delivery, so that Spotlight need not keep it. Told from the delivery alone.
  ignores?(delivered: Delivered): boolean;
}
