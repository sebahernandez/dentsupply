import type {
  IntegrationDetail,
  IntegrationHealth,
  SyncNowResult,
} from '@/lib/api/types';

/** The single health of an integration, in the Spanish of HU-054. */
export const HEALTH_LABELS: Record<IntegrationHealth, string> = {
  REQUIRES_RECONNECT: 'Requiere reconexión',
  SUSPENDED: 'Suspendida',
  ERROR: 'Con error',
  DELAYED: 'Atrasada',
  HEALTHY: 'Saludable',
};

export const HEALTH_EXPLANATIONS: Record<IntegrationHealth, string> = {
  REQUIRES_RECONNECT:
    'La tienda revocó el acceso o las credenciales vencieron. Reconecta para volver a leer tu catálogo: se conservan tus publicaciones y su historial.',
  SUSPENDED:
    'La suscripción venció, por eso la integración no se sincroniza. Se reactiva con un nuevo período.',
  ERROR:
    'La última sincronización falló. Revisa los errores de la fuente o pide sincronizar de nuevo.',
  DELAYED:
    'La última sincronización fue parcial o pasaron más de 72 horas sin una sincronización exitosa.',
  HEALTHY: 'Las sincronizaciones están al día.',
};

export type HealthTone = 'secondary' | 'outline' | 'destructive';

export function healthTone(health: IntegrationHealth): HealthTone {
  switch (health) {
    case 'HEALTHY':
      return 'secondary';
    case 'REQUIRES_RECONNECT':
    case 'ERROR':
      return 'destructive';
    case 'DELAYED':
    case 'SUSPENDED':
      return 'outline';
  }
}

/** Only a revoked integration is reconnected (the API answers 409 otherwise). */
export const canReconnect = (integration: IntegrationDetail): boolean =>
  integration.status === 'REVOKED';

/** "Sync now" needs an active source (the API answers 409 otherwise). */
export const canSyncNow = (integration: IntegrationDetail): boolean =>
  integration.status === 'ACTIVE';

/** What the user reads after asking to sync now (HU-054). */
export function describeSyncOutcome(
  result: SyncNowResult,
  formatDateTime: (iso: string) => string,
): string {
  switch (result.outcome) {
    case 'QUEUED':
      return 'Pedimos la sincronización: empezará en unos minutos.';
    case 'ALREADY_QUEUED':
      return 'Ya había una sincronización pedida y en espera: no creamos otra.';
    case 'ALREADY_RUNNING':
      return `Ya hay una sincronización en curso desde el ${formatDateTime(result.at)}: no creamos otra.`;
  }
}

/** "Available again at" message of a rejected sync (HTTP 429, HU-054). */
export function describeSyncRateLimit(
  allowedAt: unknown,
  formatDateTime: (iso: string) => string,
): string {
  return typeof allowedAt === 'string' && allowedAt
    ? `Ya pediste una sincronización hace poco. Podrás volver a pedirla desde el ${formatDateTime(allowedAt)}.`
    : 'Ya pediste una sincronización hace poco. Podrás volver a pedirla más tarde.';
}
