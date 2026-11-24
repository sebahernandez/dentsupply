import Link from 'next/link';
import { buttonVariants } from '@/components/ui/button';

/**
 * Generic "page not found". Staff-only routes show exactly this to everyone
 * else, so the screen does not reveal that those routes exist.
 */
export function NotFoundView() {
  return (
    <div className="mx-auto grid max-w-md gap-4 py-16 text-center">
      <h1 className="font-heading text-2xl font-semibold">
        Página no encontrada
      </h1>
      <p className="text-sm text-muted-foreground">
        No encontramos lo que buscas. Revisa la dirección o vuelve al inicio.
      </p>
      <Link href="/" className={buttonVariants({ variant: 'outline' })}>
        Ir al inicio
      </Link>
    </div>
  );
}
