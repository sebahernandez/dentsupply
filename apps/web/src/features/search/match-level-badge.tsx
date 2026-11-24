import { Badge } from '@/components/ui/badge';
import type { SearchLevel } from '@/lib/api/types';
import { LEVEL_COPY, UNCLASSIFIED_COPY } from './labels';

const VARIANTS = {
  EXACT: 'default',
  POSSIBLE: 'secondary',
  ALTERNATIVE: 'outline',
} as const;

/**
 * The match level of an offer with its plain-language explanation (HU-004).
 * A publication without a canonical product has no level: it is labeled
 * "Sin clasificar" and never shown as a weak match.
 */
export function MatchLevelBadge({ level }: { level: SearchLevel | null }) {
  const copy = level ? LEVEL_COPY[level] : UNCLASSIFIED_COPY;
  return (
    <div className="grid gap-1" data-testid="level">
      <Badge
        variant={level ? VARIANTS[level] : 'outline'}
        data-level={level ?? 'NONE'}
        className="w-fit"
      >
        {copy.label}
      </Badge>
      <p className="text-xs text-muted-foreground">{copy.explanation}</p>
    </div>
  );
}
