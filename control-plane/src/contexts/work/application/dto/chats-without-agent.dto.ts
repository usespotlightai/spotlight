export interface ChatsWithoutAgentDto {
  readonly chats: number;
  readonly running: number;
  readonly openProposals: number;
  readonly privateArtifacts: number;
  readonly keptTasks: number;
  readonly heldTasks: number;
  readonly deleted: number;
  readonly failed: number;
  readonly next: string | null;
}
