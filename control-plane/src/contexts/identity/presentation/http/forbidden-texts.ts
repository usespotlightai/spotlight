import type { Permission } from '@identity/domain/value-objects/permission.vo';
import type { ForbiddenText } from '@platform/http/resources/forbidden-acts';

const changing: ForbiddenText = (kind) => [
  `Not allowed to change the ${kind}`,
  `You can view this ${kind}. Your workspace role or token doesn’t allow changes.`,
];

export const FORBIDDEN_TEXTS: Readonly<
  Record<Exclude<Permission, 'read'>, ForbiddenText>
> = {
  configure: changing,
  secrets: changing,
  runners: changing,
  trusts: changing,
  administer: (kind) => [
    `Not allowed to administer the ${kind}`,
    `Only workspace admins can do this. Tokens can’t administer this ${kind}.`,
  ],
  'create-workspaces': () => [
    'Not allowed to create a workspace',
    'Workspace tokens can’t create workspaces. Sign in with your account to create one.',
  ],
  plan: () => [
    'Not allowed to plan',
    'Sign in with your account or use a token with the plan scope.',
  ],
};
