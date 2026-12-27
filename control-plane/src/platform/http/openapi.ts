import type { INestApplication } from '@nestjs/common';
import {
  DocumentBuilder,
  type OpenAPIObject,
  SwaggerModule,
} from '@nestjs/swagger';
import {
  type ApiConvention,
  ApiConventions,
} from '@platform/http/api-conventions';
import { ForbiddenActs } from '@platform/http/resources/forbidden-acts';
import {
  API_VERSION,
  API_VERSION_HEADER,
  CLIENT_HEADER,
  IDEMPOTENCY_KEY_HEADER,
  IDEMPOTENT_REPLAY_HEADER,
  PROBLEM_CONTENT_TYPE,
  RESOURCE_EXTENSION,
} from '@platform/http/resources/resource-headers';
import { RESOURCE_API, RESOURCES } from '@platform/http/routes';

const resourceConventions = (forbiddenActs: readonly string[]): string =>
  `
HTTP API for the Spotlight Control Plane.

## Resource conventions

Operations marked \`${RESOURCE_EXTENSION}\` manage the configuration resources used by the Terraform provider. Use the resource ID to address a resource under \`/${RESOURCES}\`.

- **Stable IDs.** Spotlight assigns an \`id\` when it creates a resource. The ID never changes.
- **Reads and writes.** Both return the full resource, including default values. Compare this response with your intended configuration to detect drift.
- **Concurrent changes.** Each change increments \`version\`. Send the strong \`ETag\` from the last response, including its quotes (for example, \`"3"\`), in \`If-Match\` when updating or deleting a resource. A missing header returns 428. A stale version returns 409 with \`currentVersion\` in the body and the current \`ETag\` in the headers. Removing a resource that another resource still uses returns 409 \`in-use\`.
- **Idempotent creates.** Include \`${IDEMPOTENCY_KEY_HEADER}\` in every create request. Retry with the same key and body within 24 hours to get the original resource with \`${IDEMPOTENT_REPLAY_HEADER}: true\`. Reusing the key with a different body returns 422.
- **Errors.** Responses use \`${PROBLEM_CONTENT_TYPE}\` (RFC 9457). Use the stable \`type\` field to handle errors programmatically. For validation errors, each entry in \`errors\` includes the field’s \`path\`, such as \`stations[2].check\`. Quote complex keys as in Terraform, for example \`on["task.opened"][0].to.thread\`.
- **API versions.** The path specifies the major version, such as \`/${RESOURCE_API}\`. Clients can send \`${API_VERSION_HEADER}\`. Each response identifies the version in use, currently \`${API_VERSION}\`. Within a version, Spotlight may add fields and operations. Removing, renaming or changing their meaning requires a new major version.
- **Permissions.** If you can read a resource but can’t change it, a write returns 403 \`forbidden\`. The \`permission\` field identifies the missing permission, one of ${forbiddenActs.map((act) => `\`${act}\``).join(', ')}. Resources you can’t read return 404.
- **Audit history.** Identify your client in \`${CLIENT_HEADER}\` (for example, \`terraform-provider/<version>\` or \`web\`). Spotlight records the client and the person or token responsible for each configuration change.
- **Import by address.** Use the import operation to look up a resource by its \`address\` for \`terraform import\`. Use the workspace slug for a workspace, the team key for a team, and the team key followed by the resource key for a team resource, such as \`core/delivery\`.
`.trim();

const descriptionWith = (
  conventions: readonly ApiConvention[],
  forbiddenActs: readonly string[],
): string =>
  [
    resourceConventions(forbiddenActs),
    ...conventions.map(({ title, text }) => `- **${title}.** ${text}`),
  ].join('\n');

const openApiConfig = (
  conventions: readonly ApiConvention[],
  forbiddenActs: readonly string[],
) =>
  new DocumentBuilder()
    .setTitle('Spotlight Control Plane')
    .setDescription(descriptionWith(conventions, forbiddenActs))
    .setVersion(API_VERSION)
    .addServer('/api')
    .addBearerAuth({
      type: 'http',
      scheme: 'bearer',
      bearerFormat: 'opaque',
      description: 'A workspace token',
    })
    .build();

const withForbiddenActs = (
  document: OpenAPIObject,
  forbiddenActs: readonly string[],
): OpenAPIObject => {
  const problem = document.components?.schemas?.ProblemResponseDto;
  const properties =
    problem !== undefined && 'properties' in problem
      ? problem.properties
      : undefined;
  const permission = properties?.permission;

  if (
    properties !== undefined &&
    permission !== undefined &&
    !('$ref' in permission)
  ) {
    const { type, ...rest } = permission;
    properties.permission = { type, enum: [...forbiddenActs], ...rest };
  }

  return document;
};

export const buildOpenApiDocument = (app: INestApplication): OpenAPIObject => {
  const forbiddenActs = app.get(ForbiddenActs).acts;

  return withForbiddenActs(
    SwaggerModule.createDocument(
      app,
      openApiConfig(app.get(ApiConventions).all, forbiddenActs),
    ),
    forbiddenActs,
  );
};
