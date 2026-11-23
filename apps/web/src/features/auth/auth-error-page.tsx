'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { AuthCard } from '@/components/layout/auth-card';
import { buttonVariants } from '@/components/ui/button';
import { oauthErrorMessage } from '@/lib/errors/messages';

/** Landing for authentication errors reported by Better Auth (`?error=`). */
export function AuthErrorContainer() {
  const code = useSearchParams().get('error');
  return (
    <AuthCard
      title="No pudimos completar el ingreso"
      description={
        code
          ? oauthErrorMessage(code)
          : 'Ocurrió un error al ingresar. Inténtalo de nuevo.'
      }
    >
      <Link href="/sign-in" className={buttonVariants()}>
        Volver a iniciar sesión
      </Link>
    </AuthCard>
  );
}
