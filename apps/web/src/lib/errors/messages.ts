import {
  isApiError,
  NETWORK_ERROR,
  UNKNOWN_ERROR,
  type FieldErrors,
} from '@/lib/api/client';

/**
 * Single place that maps stable API error codes to user-facing Spanish copy.
 * The API's own `message` is never shown for codes listed here, so the UI copy
 * can change without touching the API.
 */
export const ERROR_MESSAGES: Record<string, string> = {
  [NETWORK_ERROR]:
    'No pudimos conectar con el servidor. Revisa tu conexión e inténtalo de nuevo.',
  [UNKNOWN_ERROR]: 'Ocurrió un error inesperado. Inténtalo de nuevo.',
  UNAUTHENTICATED: 'Tu sesión no es válida. Inicia sesión de nuevo.',
  FORBIDDEN: 'No tienes permiso para realizar esta acción.',
  NOT_FOUND: 'No encontramos lo que buscas.',
  UNTRUSTED_ORIGIN: 'No pudimos validar el origen de la solicitud.',
  VALIDATION_FAILED: 'Revisa los datos marcados e inténtalo de nuevo.',
  PROFILE_INCOMPLETE:
    'Completa tu perfil (tipo de cuenta y, si eres profesional, tu especialidad odontológica) para usar la plataforma.',
  ACCOUNT_TYPE_NOT_ALLOWED:
    'Esta función no está disponible para el tipo de cuenta que tienes.',
  ACCOUNT_TYPE_IMMUTABLE:
    'El tipo de cuenta no se puede cambiar. Para usar el otro tipo, registra otra cuenta con otro correo.',
  REQUEST_ALREADY_OPEN:
    'Ya tienes una solicitud en revisión. Puedes cancelarla para enviar otra.',
  SUPPLIER_ALREADY_REGISTERED:
    'Esta empresa ya está registrada en DentSupply. Pide acceso al propietario (OWNER) de su cuenta de proveedor.',
  ALREADY_SUPPLIER_MEMBER: 'Tu cuenta ya pertenece a un proveedor.',
  SUBSCRIPTION_REQUIRED:
    'Tu proveedor no tiene una suscripción vigente: solo puedes ver el estado de la suscripción.',
  SUPPLIER_PERMISSION_DENIED: 'Tu rol en el proveedor no permite esta acción.',
  SUPPLIER_REQUEST_NOT_ALLOWED:
    'Necesitas una cuenta verificada para enviar una solicitud de proveedor.',
  CONFLICT_OF_INTEREST:
    'No puedes decidir esta solicitud: eres quien la envió o tienes un rol en un proveedor.',
  LAST_OWNER:
    'El proveedor debe conservar al menos un propietario (OWNER). Asigna ese rol a otro miembro primero.',
  REQUEST_NOT_PENDING: 'La solicitud ya no está pendiente.',
  /** Client-side code: a staff decision lost the race (HU-057). */
  REQUEST_ALREADY_DECIDED:
    'La solicitud ya fue decidida por otro administrador.',
  NOT_REVOKED: 'Solo se reconecta una integración que requiere reconexión.',
  SOURCE_NOT_ACTIVE: 'Solo se puede sincronizar una integración activa.',
  SYNC_RATE_LIMITED:
    'Ya se pidió una sincronización manual hace poco. Podrás volver a pedirla más tarde.',
  NOT_A_PRIVATE_INTEGRATION:
    'Solo se pueden desconectar las integraciones privadas de tu tienda.',
  INVALID_SHOP:
    'Ingresa el dominio de tu tienda con el formato mitienda.myshopify.com.',
  APP_NOT_CONFIGURED:
    'La aplicación de Shopify de tu empresa aún no está configurada. Escríbenos para activarla.',
  SHOP_ALREADY_CONNECTED: 'Esa tienda ya está conectada a otro proveedor.',
  INVALID_STORE_URL:
    'La dirección de tu tienda no es válida. Ingresa la dirección https de tu sitio, sin ruta (por ejemplo, https://mitienda.cl).',
  STORE_UNREACHABLE:
    'No pudimos conectar con tu tienda. Revisa la dirección e inténtalo de nuevo.',
  STORE_REDIRECTS:
    'Tu tienda redirige a otra dirección. Ingresa la dirección final de tu sitio.',
  STORE_ALREADY_CONNECTED: 'Esa tienda ya está conectada a otro proveedor.',
  PERIOD_OVERLAP:
    'El período se superpone con otro período de suscripción del mismo proveedor.',
  INVALID_PERIOD: 'La fecha de término debe ser posterior a la de inicio.',
  SUPPLIER_NOT_ASSOCIATE: 'Solo los proveedores asociados tienen suscripción.',
  INVALID_DOMAIN:
    'El dominio debe ser una dirección https de un sitio (sin credenciales ni dirección IP).',
  INVALID_INPUT: 'Los datos de la fuente no son válidos.',
  DOMAIN_ALREADY_REGISTERED: 'Ya existe una fuente pública para ese dominio.',
  NOT_PUBLIC_SOURCE:
    'Solo las fuentes públicas necesitan evidencia de permiso.',
  INVALID_STATE: 'La fuente no está en un estado que permita esta acción.',
  EVIDENCE_REQUIRED:
    'Una fuente pública solo se reanuda con evidencia de permiso vigente: registra primero la verificación.',
  EVIDENCE_IN_FUTURE: 'La fecha de verificación no puede ser futura.',
  EVIDENCE_TOO_OLD:
    'La evidencia de términos de uso debe haberse verificado en los últimos 90 días.',
  INVALID_URL:
    'Todas las URLs deben ser https y estar en el dominio exacto de la fuente (sin credenciales ni puerto).',
  TOO_MANY_URLS: 'La lista no puede superar las 5.000 URLs.',
  EMAIL_NOT_VERIFIED: 'Debes verificar tu correo antes de ingresar.',
  INVALID_CREDENTIALS: 'Email o contraseña incorrectos.',
  INVALID_LINK: 'El enlace no es válido o venció.',
  IDENTITY_CONFIRMATION_FAILED:
    'No pudimos confirmar tu identidad. Revisa tu contraseña o vuelve a ingresar con Google.',
  PASSWORD_ALREADY_SET:
    'Tu cuenta ya tiene una contraseña. Usa la recuperación de contraseña para cambiarla.',
  GOOGLE_UNAVAILABLE: 'El ingreso con Google no está disponible por ahora.',
  GOOGLE_NOT_LINKED: 'Tu cuenta no tiene Google vinculado.',
  LAST_LOGIN_METHOD:
    'Google es tu único método de acceso. Primero crea una contraseña.',
  SESSION_NOT_FOUND: 'Esa sesión ya no existe.',
  CLINIC_CREATION_NOT_ALLOWED:
    'Necesitas una cuenta verificada con tu especialidad completa para crear una clínica.',
  CLINIC_ADMIN_REQUIRED:
    'Esta acción requiere el rol de administrador de la clínica.',
  LAST_ADMIN:
    'La clínica debe conservar al menos un administrador. Asigna el rol de administrador a otro miembro primero.',
  ALREADY_MEMBER: 'Ese correo ya pertenece a un miembro de la clínica.',
  INVALID_INVITATION:
    'La invitación no es válida: venció, fue revocada, ya se usó o el enlace fue alterado.',
  INVITATION_NOT_PENDING: 'La invitación ya no está pendiente.',
  REASON_REQUIRED: 'El motivo es obligatorio.',
  REASON_TOO_LONG: 'El motivo no puede superar los 500 caracteres.',
  COMMENT_TOO_LONG: 'El comentario no puede superar los 1000 caracteres.',
  INVALID_CORRECTION:
    'La corrección no es válida. Revisa los datos ingresados.',
  VARIANT_NOT_FOUND: 'La variante elegida no existe o ya no está vigente.',
  NOTHING_TO_REVERT: 'No hay una decisión manual que revertir.',
  SEARCH_FAILED:
    'No pudimos completar la búsqueda. Inténtalo de nuevo en un momento.',
  QUOTA_EXHAUSTED:
    'Usaste tus búsquedas gratuitas. Crea una cuenta o inicia sesión para seguir buscando.',
  PENDING_NOT_FOUND: 'Esa búsqueda ya no está disponible.',
  // Private lists (HU-016..HU-023). The reference code of a failed list comes
  // with the list itself; these are the answers of the list endpoints.
  FILE_EMPTY: 'El archivo está vacío.',
  FILE_TOO_LARGE: 'El archivo supera el máximo de 10 MB.',
  UNSUPPORTED_FORMAT:
    'Formato no aceptado. Puedes subir XLSX, CSV, PDF, JPG, PNG o WEBP, o pegar el texto de tu lista.',
  FORMAT_MISMATCH:
    'El formato del archivo no es válido: su contenido no corresponde a su extensión.',
  MACROS_NOT_ALLOWED:
    'Las planillas con macros no se aceptan. Guárdala como XLSX sin macros y vuelve a subirla.',
  PASSWORD_PROTECTED:
    'No se aceptan archivos protegidos con contraseña. Quita la protección y vuelve a subirlo.',
  TEXT_EMPTY: 'El texto está vacío.',
  TEXT_TOO_LONG: 'El texto supera el máximo de 20.000 caracteres.',
  STORAGE_UNAVAILABLE:
    'No pudimos guardar el archivo en este momento. Inténtalo de nuevo en unos minutos.',
  PROCESSING_IN_PROGRESS:
    'La lista se está procesando. Espera a que termine para volver a procesarla.',
  LIST_CONFIRMED:
    'La lista está confirmada y solo se puede leer. Crea una nueva versión para cambiarla.',
  LIST_NOT_EDITABLE:
    'La lista se está procesando. Podrás editarla cuando termine.',
  LIST_NOT_FAILED: 'Solo una lista con error puede continuar con carga manual.',
  ITEM_CHANGED:
    'Este ítem cambió desde que lo abriste. Revisa la versión actual antes de volver a guardar.',
  NO_ORIGINAL: 'Este ítem se agregó a mano y no tiene un original extraído.',
  REASON_NOT_OPEN: 'Ese motivo de revisión ya no está abierto.',
  LIST_NOT_REVIEWABLE:
    'Solo se puede confirmar una lista en borrador que ya terminó de procesarse.',
  LIST_ALREADY_CONFIRMED: 'La lista ya fue confirmada.',
  CONFIRMATION_BLOCKED:
    'Faltan pendientes por resolver antes de confirmar la lista.',
  REPROCESS_CONFIRMATION_REQUIRED:
    'Volver a procesar reemplazará los ítems extraídos, incluidos los que editaste. Confirma para continuar.',
  LIST_EMPTY: 'La lista no tiene ítems. Agrega al menos uno para confirmarla.',
  SEARCH_IN_PROGRESS:
    'Los resultados de esta versión se están buscando. Espera a que termine para actualizarlos.',
  // Dual comparison and RFQ drafts (HU-043..HU-050).
  DRAFT_NOT_COMPARABLE:
    'Solo se comparan versiones confirmadas. Confirma la lista para compararla.',
  SEARCH_RESULTS_OUTDATED:
    'Los resultados guardados de esta versión son anteriores y no identifican a los proveedores. Actualiza los resultados de la versión y vuelve a comparar.',
  OFFER_NOT_IN_RESULTS:
    'Esa oferta ya no está entre los resultados guardados de este ítem. Actualiza la pantalla para ver el estado actual.',
  OFFER_ALREADY_ELIGIBLE:
    'Las ofertas con coincidencia exacta participan sin necesidad de aprobarlas.',
  ALTERNATIVE_CONFIRMATION_REQUIRED:
    'Esta oferta es una alternativa y no es equivalente al producto buscado. Confirma de forma explícita que quieres usarla en este ítem.',
  SELECTION_EXISTS:
    'Esta comparación ya tiene una selección. Puedes reiniciarla desde la estrategia elegida.',
  NO_SELECTION:
    'Primero elige una estrategia como punto de partida para crear la selección.',
  SELECTION_CHANGED:
    'La selección cambió desde que la abriste (por ejemplo, en otra pestaña). Mostramos la versión actual; tu último cambio no se guardó.',
  OFFER_NOT_ASSIGNABLE:
    'Esa oferta no participó en esta comparación. Para usar una alternativa que aprobaste después, compara de nuevo.',
  QUANTITY_FIXED:
    'Las cantidades vienen de la versión de la lista y no se editan aquí. Crea una versión nueva para cambiarlas.',
  SELECTION_EMPTY:
    'La selección no tiene ítems asignados: no hay proveedores a quienes solicitar cotización.',
  REGENERATE_CONFIRMATION_REQUIRED:
    'Volver a generar los borradores reemplazará su texto y se perderán las ediciones que hiciste. Confirma para continuar.',
  VARIANT_CHOICE_NOT_NEEDED:
    'Este ítem tiene una sola variante en sus resultados: no requiere elegir variante.',
  VARIANT_NOT_IN_RESULTS:
    'Una de las variantes ya no está entre los resultados guardados de este ítem. Actualiza la pantalla para ver el estado actual.',
  INVITATION_EMAIL_MISMATCH:
    'Esta invitación fue enviada a otro correo. Inicia sesión con una cuenta verificada con el correo invitado.',
};

export function messageForCode(code: string): string {
  return ERROR_MESSAGES[code] ?? ERROR_MESSAGES[UNKNOWN_ERROR];
}

/** User-facing message for any thrown value. */
export function errorMessage(error: unknown): string {
  return isApiError(error)
    ? messageForCode(error.code)
    : ERROR_MESSAGES[UNKNOWN_ERROR];
}

/** First message per field, as shown under each input. */
export function fieldErrorsOf(error: unknown): Record<string, string> {
  if (!isApiError(error)) return {};
  return firstMessages(error.fields);
}

/**
 * Splits an error into per-field messages and one form-level message. Errors
 * the API reports on the whole body (`_`) or without fields go to the form.
 */
export function describeError(error: unknown): {
  fields: Record<string, string>;
  formError?: string;
} {
  const { _: general, ...fields } = fieldErrorsOf(error);
  if (Object.keys(fields).length > 0) return { fields, formError: general };
  return { fields: {}, formError: general ?? errorMessage(error) };
}

export function firstMessages(fields: FieldErrors): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [name, messages] of Object.entries(fields)) {
    if (messages[0]) result[name] = messages[0];
  }
  return result;
}

/**
 * Better Auth redirects back with `?error=<code>` when the Google flow fails
 * (HU-008). Codes are lowercase snake_case.
 */
export const OAUTH_ERROR_MESSAGES: Record<string, string> = {
  account_not_linked:
    'Ya existe una cuenta con ese correo. Inicia sesión con tu método actual y vincula Google desde tu perfil.',
  access_denied:
    'Cancelaste el ingreso con Google. Puedes intentarlo de nuevo o ingresar con tu correo.',
  email_does_not_match:
    'La cuenta de Google tiene otro correo. Usa una cuenta de Google con el mismo correo de tu cuenta.',
  account_already_linked_to_different_user:
    'Esa cuenta de Google ya está vinculada a otra cuenta.',
};

const OAUTH_FALLBACK =
  'No pudimos completar el ingreso con Google. Inténtalo de nuevo o ingresa con tu correo.';

export function oauthErrorMessage(code: string): string {
  return OAUTH_ERROR_MESSAGES[code] ?? OAUTH_FALLBACK;
}
