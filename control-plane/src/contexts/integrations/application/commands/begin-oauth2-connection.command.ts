import type { ActsAsKind } from '@integrations/domain/value-objects/acts-as.vo';

// The servers and the token address that the page showed.
export interface AgreedOffer {
  readonly servers: readonly string[];
  readonly tokenUrl: string;
}

export class BeginOAuth2ConnectionCommand {
  constructor(
    readonly teamId: string,
    readonly integration: string,
    readonly viewerId: string,
    readonly actsAs: ActsAsKind | null,
    readonly returnTo: string | null,
    readonly agreed: AgreedOffer | null,
  ) {}
}
