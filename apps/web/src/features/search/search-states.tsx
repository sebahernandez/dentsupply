import Link from 'next/link';
import type { ReactNode } from 'react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button, buttonVariants } from '@/components/ui/button';
import type { SearchQuota } from '@/lib/api/types';
import { withNext } from '@/lib/safe-redirect';
import { describeQuota } from './labels';

/** The remaining free searches of an anonymous visitor, unobtrusively. */
export function QuotaIndicator({ quota }: { quota: SearchQuota | null }) {
  return (
    <p
      role="status"
      aria-live="polite"
      className="min-h-5 text-xs text-muted-foreground"
      data-testid="quota"
    >
      {quota ? describeQuota(quota) : ''}
    </p>
  );
}

/**
 * The search could not run. This is never shown as "no results": it carries
 * the reference code (request id) for support and a retry, and no technical
 * detail (HU-006).
 */
export function SearchErrorView({
  message,
  requestId,
  onRetry,
  children,
}: {
  message: string;
  requestId?: string | null;
  onRetry?: () => void;
  children?: ReactNode;
}) {
  return (
    <Alert variant="destructive" data-testid="search-error">
      <AlertTitle>No pudimos completar la búsqueda</AlertTitle>
      <AlertDescription className="grid gap-2">
        <span>{message}</span>
        {requestId ? (
          <span className="text-xs">
            Código de referencia:{' '}
            <code data-testid="request-id">{requestId}</code>
          </span>
        ) : null}
        {children}
        {onRetry ? (
          <Button
            variant="outline"
            size="sm"
            className="w-fit"
            onClick={onRetry}
          >
            Reintentar
          </Button>
        ) : null}
      </AlertDescription>
    </Alert>
  );
}

/** A search that ran without errors and found nothing (HU-003, HU-006). */
export function EmptyResults({
  query,
  filtered,
  onClearFilters,
}: {
  query: string;
  filtered: boolean;
  onClearFilters?: () => void;
}) {
  return (
    <div
      className="grid gap-2 rounded-xl border p-6 text-sm"
      data-testid="empty-results"
    >
      <p className="font-medium">Sin resultados para «{query}»</p>
      <p className="text-muted-foreground">
        {filtered
          ? 'Ningún producto cumple todos los filtros aplicados.'
          : 'No hay productos que coincidan con tu búsqueda. Revisa la ortografía o prueba con otro nombre, marca o código.'}
      </p>
      {filtered && onClearFilters ? (
        <Button
          variant="outline"
          size="sm"
          className="w-fit"
          onClick={onClearFilters}
        >
          Quitar filtros
        </Button>
      ) : null}
    </div>
  );
}

/**
 * Anonymous quota spent (HU-001, HU-002): no results are shown, and the visitor
 * is invited to sign up. The query is kept for 24 hours only when the API says
 * it saved it.
 */
export function QuotaExhaustedView({
  query,
  pendingSaved,
  next = '/search',
}: {
  query: string;
  pendingSaved: boolean;
  next?: string;
}) {
  return (
    <section
      className="grid gap-3 rounded-xl border p-6"
      aria-labelledby="quota-exhausted-heading"
      data-testid="quota-exhausted"
    >
      <h2 id="quota-exhausted-heading" className="font-heading text-lg">
        Usaste tus búsquedas gratuitas
      </h2>
      <p className="text-sm">
        Crea una cuenta gratuita o inicia sesión para seguir buscando.
      </p>
      {pendingSaved ? (
        <p className="text-sm text-muted-foreground">
          Guardamos tu búsqueda «{query}» durante 24 horas: cuando ingreses con
          una cuenta verificada, desde este mismo navegador, podrás continuarla.
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Link href={withNext('/sign-up', next)} className={buttonVariants()}>
          Crear cuenta
        </Link>
        <Link
          href={withNext('/sign-in', next)}
          className={buttonVariants({ variant: 'outline' })}
        >
          Iniciar sesión
        </Link>
      </div>
    </section>
  );
}
