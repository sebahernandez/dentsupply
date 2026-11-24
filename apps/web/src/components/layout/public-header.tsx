import Link from 'next/link';
import { buttonVariants } from '@/components/ui/button';

/** Header of the pages anonymous visitors can use (the search, HU-001). */
export function PublicHeader() {
  return (
    <header className="border-b">
      <div className="mx-auto flex w-full max-w-5xl flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3">
        <Link href="/" className="font-heading text-base font-semibold">
          DentSupply
        </Link>
        <nav aria-label="Acceso" className="ml-auto flex items-center gap-2">
          <Link
            href="/sign-in?next=%2Fsearch"
            className={buttonVariants({ variant: 'outline', size: 'sm' })}
          >
            Iniciar sesión
          </Link>
          <Link
            href="/sign-up?next=%2Fsearch"
            className={buttonVariants({ size: 'sm' })}
          >
            Crear cuenta
          </Link>
        </nav>
      </div>
    </header>
  );
}
