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
