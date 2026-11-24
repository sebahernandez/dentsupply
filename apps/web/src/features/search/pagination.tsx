import Link from 'next/link';
import { buttonVariants } from '@/components/ui/button';
import { cn } from '@/lib/utils';

/** Previous/next as real links: bookmarkable and keyboard friendly. */
export function Pagination({
  page,
  totalPages,
  hrefFor,
}: {
  page: number;
  totalPages: number;
  hrefFor: (page: number) => string;
}) {
  if (totalPages <= 1) return null;
  const disabled = cn(
    buttonVariants({ variant: 'outline', size: 'sm' }),
    'pointer-events-none opacity-50',
  );
  return (
    <nav
      aria-label="Paginación de resultados"
      className="flex flex-wrap items-center justify-between gap-3"
    >
      {page > 1 ? (
        <Link
          href={hrefFor(page - 1)}
          className={buttonVariants({ variant: 'outline', size: 'sm' })}
        >
          Anterior
        </Link>
      ) : (
        <span aria-disabled="true" className={disabled}>
          Anterior
        </span>
      )}
      <span className="text-sm text-muted-foreground" data-testid="page-info">
        Página {page} de {totalPages}
      </span>
      {page < totalPages ? (
        <Link
          href={hrefFor(page + 1)}
          className={buttonVariants({ variant: 'outline', size: 'sm' })}
        >
          Siguiente
        </Link>
      ) : (
        <span aria-disabled="true" className={disabled}>
          Siguiente
        </span>
      )}
    </nav>
  );
}
