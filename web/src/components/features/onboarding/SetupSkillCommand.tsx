import { CopyBlock } from '@/components/shared/CopyBlock';
import { atAddress } from '@/lib/cli-command';

type SetupSkillCommandProps = {
  origin: string;
};

export function SetupSkillCommand({ origin }: SetupSkillCommandProps) {
  return (
    <div className="flex w-full flex-col gap-2">
      <CopyBlock
        text={atAddress('spotlight skills add setup', origin)}
        label="Copy command"
      />
      <p className="text-muted-foreground text-sm leading-6">
        Run it in the repository for your Terraform. Then ask your agent to run
        /spotlight-setup. The first apply needs a workspace owner or admin.
      </p>
    </div>
  );
}
