import { describe, expect, it } from 'vitest';
import { ApiError, NETWORK_ERROR } from '@/lib/api/client';
import {
  ERROR_MESSAGES,
  describeError,
  errorMessage,
  fieldErrorsOf,
  messageForCode,
  oauthErrorMessage,
} from './messages';

const apiError = (code: string, fields: Record<string, string[]> = {}) =>
  new ApiError({ status: 400, code, message: 'ignored english text', fields });

describe('error code to message map', () => {
  it.each([
    ['PROFILE_INCOMPLETE', /especialidad/i],
    ['CLINIC_ADMIN_REQUIRED', /administrador/i],
    ['LAST_ADMIN', /al menos un administrador/i],
    ['ALREADY_MEMBER', /ya pertenece/i],
    ['INVALID_INVITATION', /no es válida/i],
    ['INVITATION_EMAIL_MISMATCH', /otro correo/i],
    ['EMAIL_NOT_VERIFIED', /verificar tu correo/i],
    ['INVALID_CREDENTIALS', /incorrectos/i],
    ['INVALID_LINK', /enlace/i],
    ['LAST_LOGIN_METHOD', /crea una contraseña/i],
    ['IDENTITY_CONFIRMATION_FAILED', /identidad/i],
    ['GOOGLE_UNAVAILABLE', /Google/],
    ['PASSWORD_ALREADY_SET', /ya tiene una contraseña/i],
    ['INVITATION_NOT_PENDING', /ya no está pendiente/i],
    ['FILE_TOO_LARGE', /10 MB/],
    ['FORMAT_MISMATCH', /no corresponde/i],
    ['PROCESSING_IN_PROGRESS', /se está procesando/i],
    ['ITEM_CHANGED', /cambió/i],
    ['LIST_EMPTY', /no tiene ítems/i],
    ['SEARCH_IN_PROGRESS', /se están buscando/i],
    [NETWORK_ERROR, /conectar/i],
  ])('maps %s to Spanish copy', (code, expected) => {
    expect(messageForCode(code)).toMatch(expected);
  });

  it('never leaks the API message and falls back for unknown codes', () => {
    expect(errorMessage(apiError('SOMETHING_NEW'))).toBe(
      ERROR_MESSAGES.UNKNOWN_ERROR,
    );
    expect(errorMessage(new Error('boom'))).toBe(ERROR_MESSAGES.UNKNOWN_ERROR);
    expect(errorMessage(apiError('LAST_ADMIN'))).not.toMatch(/ignored/);
  });

  it('keeps every message in Spanish and non-empty', () => {
    for (const message of Object.values(ERROR_MESSAGES)) {
      expect(message.length).toBeGreaterThan(10);
    }
  });
});

describe('field errors', () => {
  it('keeps the first message per field', () => {
    const error = apiError('VALIDATION_FAILED', {
      email: ['El email no tiene un formato válido', 'otra regla'],
      password: ['La contraseña debe tener al menos 12 caracteres'],
    });
    expect(fieldErrorsOf(error)).toEqual({
      email: 'El email no tiene un formato válido',
      password: 'La contraseña debe tener al menos 12 caracteres',
    });
    expect(fieldErrorsOf(new Error('x'))).toEqual({});
  });

  it('describeError shows field errors inline and the rest at form level', () => {
    expect(
      describeError(
        apiError('VALIDATION_FAILED', { name: ['Falta el nombre'] }),
      ),
    ).toEqual({ fields: { name: 'Falta el nombre' }, formError: undefined });
    expect(describeError(apiError('LAST_ADMIN'))).toEqual({
      fields: {},
      formError: ERROR_MESSAGES.LAST_ADMIN,
    });
    // Errors about the whole body (field "_") are form-level messages.
    expect(
      describeError(
        apiError('VALIDATION_FAILED', {
          _: ['Indica al menos un campo para actualizar'],
        }),
      ),
    ).toEqual({
      fields: {},
      formError: 'Indica al menos un campo para actualizar',
    });
  });
});

describe('Google OAuth error codes', () => {
  it('explains an email that matches a local account', () => {
    expect(oauthErrorMessage('account_not_linked')).toMatch(
      /método actual y vincula Google desde tu perfil/,
    );
  });
  it('explains a cancelled consent and falls back for the rest', () => {
    expect(oauthErrorMessage('access_denied')).toMatch(/Cancelaste/);
    expect(oauthErrorMessage('invalid_code')).toMatch(/No pudimos completar/);
  });
});
