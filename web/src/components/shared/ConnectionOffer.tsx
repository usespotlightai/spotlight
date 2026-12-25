import { Address } from '@/components/shared/Address';
import { Tag } from '@/components/shared/Tag';
import type { ConnectionOfferResponseDto } from '@/lib/api';
import {
  formatChangedBy,
  formatServerCount,
  readableServer,
} from '@/lib/connection-offer';
import { t } from '@/lib/i18n';
import { nonEmpty } from '@/lib/non-empty';

type ConnectionOfferProps = {
  offer: ConnectionOfferResponseDto;
};

const LABEL = 'text-muted-foreground text-xs';

function Added() {
  return (
    <Tag
      size="compact"
      className="inline-flex border-transparent bg-foreground text-background"
    >
      {t('shared.connectionOffer.new')}
    </Tag>
  );
}

export function ConnectionOffer({ offer }: ConnectionOfferProps) {
  const changed = formatChangedBy(offer);

  const token = (
    <div>
      <dt className={LABEL}>{t('shared.connectionOffer.tokenAddress')}</dt>
      <dd className="flex items-center gap-2">
        <Address>{offer.tokenUrl}</Address>
        {offer.tokenUrlAdded && <Added />}
      </dd>
    </div>
  );

  return (
    <dl className="flex flex-col gap-3 text-sm">
      {offer.tokenUrlAdded && token}

      <div>
        <dt className={LABEL}>
          {offer.owner === 'person'
            ? t('shared.connectionOffer.yourAccessGoesTo')
            : t('shared.connectionOffer.theTeamsAccessGoesTo')}
        </dt>
        <dd>
          {offer.servers.length > 1 && (
            <p className="text-muted-foreground">{formatServerCount(offer)}</p>
          )}
          <ul className="flex flex-col gap-1">
            {offer.servers.map((each) => (
              <li key={each.origin} className="flex items-center gap-2">
                <Address>{readableServer(each.origin)}</Address>
                {each.added && <Added />}
              </li>
            ))}
          </ul>
        </dd>
      </div>

      <div>
        <dt className={LABEL}>{t('shared.connectionOffer.signInPage')}</dt>
        <dd>
          <Address>{readableServer(offer.authorizeUrl)}</Address>
        </dd>
      </div>

      {!offer.tokenUrlAdded && token}

      {offer.scopes.length > 0 && (
        <div>
          <dt className={LABEL}>{t('shared.connectionOffer.rights')}</dt>
          <dd className="break-words">{offer.scopes.join(', ')}</dd>
        </div>
      )}

      {nonEmpty(changed) && (
        <div>
          <dt className={LABEL}>{t('shared.connectionOffer.lastChanged')}</dt>
          <dd>{changed}</dd>
        </div>
      )}
    </dl>
  );
}
