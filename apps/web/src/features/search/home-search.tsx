'use client';

import { useRouter } from 'next/navigation';
import { SearchForm } from './search-form';
import { buildSearchHref } from './search-params';
import { QuotaIndicator } from './search-states';
import { useAnonymousQuota } from './use-anonymous-quota';

/** The search box of the landing page: opens the results route. */
export function HomeSearch() {
  const router = useRouter();
  const { quota } = useAnonymousQuota();
  return (
    <div className="grid w-full max-w-xl gap-1 text-left">
      <SearchForm
        onSubmit={(query) =>
          router.push(buildSearchHref({ query, attributes: {}, page: 1 }))
        }
      />
      <QuotaIndicator quota={quota} />
    </div>
  );
}
