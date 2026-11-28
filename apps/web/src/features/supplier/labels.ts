import type {
  SourceKind,
  SourceStatus,
  SupplierInvitationStatus,
} from '@/lib/api/types';

export const SOURCE_KIND_LABELS: Record<SourceKind, string> = {
  SHOPIFY: 'Shopify',
  WOOCOMMERCE: 'WooCommerce',
  PUBLIC: 'Sitio público',
  FILE_IMPORT: 'Archivo',
};

export const SOURCE_STATUS_LABELS: Record<SourceStatus, string> = {
  PENDING_VERIFICATION: 'Pendiente de verificación',
  ACTIVE: 'Activa',
  PAUSED: 'En pausa',
  SUSPENDED: 'Suspendida',
  REVOKED: 'Desconectada',
};

/** One plain sentence on what each state means for the supplier. */
export const SOURCE_STATUS_EXPLANATIONS: Record<SourceStatus, string> = {
  PENDING_VERIFICATION:
    'El equipo de DentSupply aún debe verificar el permiso para leer este sitio.',
  ACTIVE: 'Sus datos se están actualizando con normalidad.',
  PAUSED:
    'Se detuvo la lectura de esta fuente. El equipo de DentSupply puede reanudarla.',
  SUSPENDED:
    'Se suspendió porque la suscripción venció. Las credenciales se conservan sin usarse y se reactivan con un nuevo período.',
  REVOKED:
    'Se desconectó: las credenciales se eliminaron y sus ofertas dejaron de estar vigentes.',
};

export const SYNC_STATUS_LABELS = {
  COMPLETED: 'Completa',
  PARTIAL: 'Parcial',
  FAILED: 'Con error',
} as const;

/** Why a public run stopped on purpose (HU-033). */
export function describeStopReason(code: string): string {
  if (code === 'ACCESS_CHALLENGE') {
    return 'El sitio mostró una verificación anti-robots (por ejemplo un CAPTCHA). DentSupply no la resuelve: la lectura se detuvo.';
  }
  if (code === 'ACCESS_HTTP_429') {
    return 'El sitio pidió bajar el ritmo de solicitudes (429). La lectura se detuvo y volverá a intentarse más tarde.';
  }
  const http = /^ACCESS_HTTP_(\d{3})$/.exec(code);
  if (http) {
    return `El sitio rechazó el acceso (${http[1]}). La lectura se detuvo sin insistir.`;
  }
  return `La lectura se detuvo (${code}).`;
}

const ERROR_CODE_COPY: Record<string, string> = {
  CREDENTIALS_MISSING:
    'Faltan las credenciales de la tienda: vuelve a conectarla.',
  TOKEN_EXPIRED: 'El acceso a la tienda venció: vuelve a conectarla.',
  AUTH_REJECTED: 'La tienda rechazó el acceso: vuelve a conectarla.',
  APP_MISSING: 'La aplicación de Shopify de la empresa no está configurada.',
  SITE_UNREACHABLE: 'No se pudo conectar con la tienda.',
  ROBOTS_UNAVAILABLE: 'No se pudo leer el archivo robots.txt del sitio.',
  NO_DISCOVERY_SOURCE:
    'El sitio no declara un sitemap y no hay una lista de URLs registrada.',
  ORIGIN_MISMATCH:
    'La dirección de la tienda cambió respecto de la registrada.',
  SHOPIFY_BAD_RESPONSE: 'Shopify respondió con un formato inesperado.',
  WOOCOMMERCE_TOO_MANY_PAGES:
    'La tienda tiene más páginas de productos de las permitidas.',
};

export function describeErrorCode(code: string): string {
  return ERROR_CODE_COPY[code] ?? `La última sincronización falló (${code}).`;
}

/** Lines that describe the last synchronization of a source. */
export function describeLastSync(
  lastSync: {
    status: 'COMPLETED' | 'FAILED' | 'PARTIAL';
    finishedAt: string | null;
    stopReason: string | null;
    errorCode: string | null;
  } | null,
  formatDateTime: (iso: string) => string,
): string[] {
  if (!lastSync) return ['Aún no se ha sincronizado.'];
  const when = lastSync.finishedAt
    ? ` el ${formatDateTime(lastSync.finishedAt)}`
    : '';
  const lines = [
    `Última sincronización: ${SYNC_STATUS_LABELS[lastSync.status].toLowerCase()}${when}.`,
  ];
  if (lastSync.stopReason) lines.push(describeStopReason(lastSync.stopReason));
  if (lastSync.errorCode && lastSync.status === 'FAILED') {
    lines.push(describeErrorCode(lastSync.errorCode));
  }
  return lines;
}

export const SUPPLIER_INVITATION_STATUS_LABELS: Record<
  SupplierInvitationStatus,
  string
> = {
  PENDING: 'Pendiente',
  ACCEPTED: 'Aceptada',
  REJECTED: 'Rechazada',
  REVOKED: 'Revocada',
  EXPIRED: 'Vencida',
};

/** What the browser shows when Shopify sends the merchant back (HU-031). */
export const SHOPIFY_FAILURE_MESSAGES: Record<string, string> = {
  INVALID_SHOP:
    'El dominio de la tienda no es válido. Usa el formato mitienda.myshopify.com.',
  APP_NOT_CONFIGURED:
    'La aplicación de Shopify de tu empresa aún no está configurada. Escríbenos para activarla.',
  SHOP_ALREADY_CONNECTED: 'Esa tienda ya está conectada a otro proveedor.',
  INVALID_REQUEST:
    'Shopify envió una respuesta incompleta. No se guardó nada; inténtalo de nuevo.',
  INVALID_STATE:
    'La solicitud de conexión no es válida o venció. Inicia la conexión de nuevo desde este panel.',
  DENIED:
    'No autorizaste el acceso en Shopify. No se guardó ninguna credencial.',
  INVALID_SIGNATURE:
    'No pudimos verificar la respuesta de Shopify. No se guardó nada; inténtalo de nuevo.',
  NOT_ALLOWED:
    'Tu rol o la suscripción ya no permiten conectar integraciones. No se guardó nada.',
  EXCHANGE_FAILED:
    'Shopify no entregó el acceso. No se guardó nada; inténtalo de nuevo en unos minutos.',
  SCOPE_MISMATCH:
    'Los permisos autorizados no son los de solo lectura que pedimos. No se guardó nada.',
};

/** The WooCommerce outcomes (HU-032); the web owns the copy, not the URL. */
export const WOOCOMMERCE_FAILURE_MESSAGES: Record<string, string> = {
  UNKNOWN_TOKEN:
    'No encontramos esa solicitud de conexión. Inicia la conexión de nuevo desde el panel.',
  TOKEN_EXPIRED:
    'La solicitud de conexión venció (dura 15 minutos). Inicia la conexión de nuevo.',
  TOKEN_USED:
    'Esa solicitud de conexión ya se usó. Inicia la conexión de nuevo si necesitas reconectar.',
  DENIED: 'No autorizaste el acceso en tu tienda. No se guardó ninguna clave.',
  PERMISSION_EXCESSIVE:
    'Las claves tenían permisos de escritura. Vuelve a conectar y autoriza solo lectura; no se guardó ninguna clave.',
  INVALID_KEYS:
    'Tu tienda envió claves con un formato inesperado. No se guardó nada; inténtalo de nuevo.',
  KEYS_REJECTED:
    'Tu tienda rechazó las claves al probarlas. No se guardó nada; inténtalo de nuevo.',
  STORE_URL_INVALID:
    'La dirección de tu tienda no es válida. No se guardó ninguna clave.',
  STORE_UNREACHABLE:
    'No pudimos probar las claves en tu tienda. No se guardó nada; inténtalo de nuevo en unos minutos.',
  NOT_ALLOWED:
    'Tu rol o la suscripción ya no permiten conectar integraciones. No se guardó nada.',
  STORE_ALREADY_CONNECTED: 'Esa tienda ya está conectada a otro proveedor.',
  NOT_RECEIVED:
    'Todavía no recibimos la autorización de tu tienda. Si no aparece conectada en unos segundos, inicia la conexión de nuevo.',
  INTERNAL: 'No pudimos completar la conexión. Inténtalo de nuevo.',
};

export const CONNECTION_FALLBACK =
  'No pudimos completar la conexión. Inténtalo de nuevo.';

/** Instructions to finish revoking the access from the store itself. */
export const REVOCATION_INSTRUCTIONS: Record<SourceKind, string> = {
  SHOPIFY:
    'Para terminar de revocar el acceso, desinstala la aplicación de DentSupply desde el administrador de tu tienda Shopify (Configuración → Aplicaciones y canales de venta).',
  WOOCOMMERCE:
    'Para terminar de revocar el acceso, elimina las claves de DentSupply en tu tienda WooCommerce (WooCommerce → Ajustes → Avanzado → API REST).',
  PUBLIC:
    'Revisa en tu tienda si quedó algún acceso creado para DentSupply y revócalo desde allí.',
  FILE_IMPORT:
    'Revisa en tu tienda si quedó algún acceso creado para DentSupply y revócalo desde allí.',
};

export const SUBSCRIPTION_STATE_LABELS = {
  ACTIVE: 'Vigente',
  UPCOMING: 'Por comenzar',
  EXPIRED: 'Vencida',
  NONE: 'Sin suscripción',
} as const;
