import Link from 'next/link';
import { HomeSearch } from '@/features/search/home-search';
import { HomeRedirect } from '@/features/session/home-redirect';
import { buttonVariants } from '@/components/ui/button';

export default function Home() {
  return (
    <main className="flex flex-1 flex-col items-center justify-center gap-6 px-4 py-16 text-center">
      <div className="grid max-w-xl gap-3">
        <h1 className="text-4xl font-semibold tracking-tight">DentSupply</h1>
        <p className="text-muted-foreground">
          Compara insumos odontológicos y prepara solicitudes de cotización para
          tu consulta o clínica en Chile.
        </p>
      </div>
      <HomeSearch />
      <nav aria-label="Acceso" className="flex flex-wrap justify-center gap-3">
        <Link href="/sign-in" className={buttonVariants({ size: 'lg' })}>
          Iniciar sesión
        </Link>
        <Link
          href="/sign-up"
          className={buttonVariants({ variant: 'outline', size: 'lg' })}
        >
          Crear cuenta
        </Link>
      </nav>
      <HomeRedirect />
    </main>
  );
}
