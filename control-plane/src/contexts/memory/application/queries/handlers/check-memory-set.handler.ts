import type { WorkspaceAccessPort } from '@identity/application/ports/workspace-access.port';
import type { MemorySetCheckDto } from '@memory/application/dto/memory-set-resource.dto';
import type { MemorySetCompilerPort } from '@memory/application/ports/memory-set-compiler.port';
import type { CheckMemorySetQuery } from '@memory/application/queries/check-memory-set.query';
import {
  type MemorySetResources,
  placeCheckOf,
  warningsOf,
} from '@memory/application/services/memory-set-resources.service';
import { rethrowAsApplicationError } from '@shared-kernel/application/errors/rethrow-as-application-error';
import type { QueryHandlerPort } from '@shared-kernel/application/ports/query-handler.port';
import { TeamId } from '@shared-kernel/domain/value-objects/team-id.vo';

/** What applying a memory set would refuse, and what it would warn about, without applying it. */
export class CheckMemorySetHandler implements QueryHandlerPort<
  CheckMemorySetQuery,
  MemorySetCheckDto | null
> {
  constructor(
    private readonly access: WorkspaceAccessPort,
    private readonly compiler: MemorySetCompilerPort,
    private readonly resources: MemorySetResources,
  ) {}

  async execute(query: CheckMemorySetQuery): Promise<MemorySetCheckDto | null> {
    try {
      const permissions = await this.access.permissionsInWorkspaceOfTeam(
        TeamId.of(query.teamId),
        query.principal,
      );

      if (!permissions) {
        return null;
      }

      const compiled = this.compiler.compile(query.definition);

      if (!compiled.ok) {
        return {
          problems: compiled.problems.filter(
            (each) => each.severity !== 'warning',
          ),
          warnings: compiled.problems.filter(
            (each) => each.severity === 'warning',
          ),
        };
      }

      const [lines, writable] = await Promise.all([
        this.resources.layoutsOf(permissions.teamId),
        this.resources.writable(
          permissions.workspaceId,
          compiled.source,
          compiled.files,
        ),
      ]);

      const place = placeCheckOf(compiled.keys, lines);

      return {
        problems: place.problems,
        warnings:
          place.problems.length > 0
            ? []
            : [
                ...place.warnings,
                ...warningsOf(compiled.keys, compiled.source, writable, lines),
              ],
      };
    } catch (error) {
      rethrowAsApplicationError(error);
    }
  }
}
