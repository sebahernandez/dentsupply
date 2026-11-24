import { Badge } from '@/components/ui/badge';
import type { ReviewReasonItem } from '@/lib/api/types';
import { reasonLabel } from './labels';

/** Readable badges of why a publication is in the review queue. */
export function ReasonBadges({ reasons }: { reasons: ReviewReasonItem[] }) {
  if (reasons.length === 0) {
    return <span className="text-sm text-muted-foreground">Sin motivos</span>;
  }
  return (
    <ul aria-label="Motivos de revisión" className="flex flex-wrap gap-1.5">
      {reasons.map((reason) => (
        <li key={reason.code}>
          <Badge
            variant={reason.code === 'USER_REPORTED' ? 'outline' : 'secondary'}
            data-reason={reason.code}
          >
            {/* The Spanish copy lives in the web app, not in the API label. */}
            {reasonLabel(reason.code)}
          </Badge>
        </li>
      ))}
    </ul>
  );
}
