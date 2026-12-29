import { CONFIGURATION_AS_CODE } from '@identity/application/ports/configuration-as-code.port';
import { CONFIGURATION_AUDIT } from '@identity/application/ports/configuration-audit.port';
import { MEMBER_DIRECTORY } from '@identity/application/ports/member-directory.port';
import { MEMBER_LOOKUP } from '@identity/application/ports/member-lookup.port';
import { OIDC_TRUST_CONFIGURATION } from '@identity/application/ports/oidc-trust-configuration.port';
import { PERSON_READER } from '@identity/application/ports/person-reader.port';
import { SUSPENDED_MEMBERS } from '@identity/application/ports/suspended-members.port';
import { TEAM_DEPENDENTS } from '@identity/application/ports/team-dependents.port';
import { TEAM_DIRECTORY } from '@identity/application/ports/team-directory.port';
import { TEAM_JOIN_DATES } from '@identity/application/ports/team-join-dates.port';
import { WORKSPACE_ACCESS } from '@identity/application/ports/workspace-access.port';
import { WORKSPACE_DEPENDENTS } from '@identity/application/ports/workspace-dependents.port';
import { WORKSPACE_DIRECTORY } from '@identity/application/ports/workspace-directory.port';
import { WORKSPACE_OUTBOUND_HOSTS } from '@identity/application/ports/workspace-outbound-hosts.port';
import { WORKSPACE_OUTBOUND_SCOPE } from '@identity/application/ports/workspace-outbound-scope.port';
import { WORKSPACE_READER } from '@identity/application/ports/workspace-reader.port';
import {
  IDENTITY_CONTROLLERS,
  IDENTITY_PROVIDERS,
} from '@identity/identity.wiring';
import { AuthenticationModule } from '@identity/infrastructure/auth/auth.module';
import { Module } from '@nestjs/common';

@Module({
  imports: [AuthenticationModule],
  controllers: [...IDENTITY_CONTROLLERS],
  providers: [...IDENTITY_PROVIDERS],
  exports: [
    WORKSPACE_ACCESS,
    TEAM_DIRECTORY,
    TEAM_JOIN_DATES,
    TEAM_DEPENDENTS,
    WORKSPACE_DEPENDENTS,
    WORKSPACE_DIRECTORY,
    WORKSPACE_READER,
    WORKSPACE_OUTBOUND_HOSTS,
    WORKSPACE_OUTBOUND_SCOPE,
    CONFIGURATION_AUDIT,
    PERSON_READER,
    MEMBER_DIRECTORY,
    MEMBER_LOOKUP,
    SUSPENDED_MEMBERS,
    OIDC_TRUST_CONFIGURATION,
    CONFIGURATION_AS_CODE,
    AuthenticationModule,
  ],
})
export class IdentityModule {}
