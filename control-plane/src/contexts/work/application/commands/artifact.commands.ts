export class PublishArtifactCommand {
  constructor(
    readonly runId: string,
    readonly runnerId: string,
    // Null for the name of the file.
    readonly title: string | null,
    readonly file: string,
  ) {}
}

export class ShareArtifactCommand {
  constructor(
    readonly teamId: string,
    readonly artifactId: string,
    readonly sharedBy: string,
  ) {}
}

export class DeleteArtifactCommand {
  constructor(
    readonly teamId: string,
    readonly artifactId: string,
    readonly deletedBy: string,
  ) {}
}
