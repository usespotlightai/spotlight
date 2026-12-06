export type AppGrant = 'workflows';

export class AppGrants {
  private constructor(private readonly lacking: ReadonlySet<AppGrant>) {}

  static of(granted: { workflows: boolean }): AppGrants {
    return new AppGrants(
      new Set<AppGrant>(granted.workflows ? [] : ['workflows']),
    );
  }

  static unread(): AppGrants {
    return new AppGrants(new Set());
  }

  lacks(grant: AppGrant): boolean {
    return this.lacking.has(grant);
  }

  equals(other: AppGrants): boolean {
    return (
      other instanceof AppGrants &&
      other.lacking.size === this.lacking.size &&
      [...this.lacking].every((each) => other.lacking.has(each))
    );
  }
}
