import { DOCS_URL } from '@/lib/docs';

const DOCS = `${DOCS_URL}/docs/reference/terraform`;

type TerraformResourceLinkProps = {
  resource: 'integration' | 'secret' | 'skill' | 'memories';
};

export function TerraformResourceLink({
  resource,
}: TerraformResourceLinkProps) {
  return (
    <a
      href={`${DOCS}/${resource}`}
      target="_blank"
      rel="noopener noreferrer"
      className="underline underline-offset-2 hover:text-foreground"
    >
      {`spotlight_${resource}`}
    </a>
  );
}
