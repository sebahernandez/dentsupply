import { describe, expect, it } from 'vitest';
import {
  newVisitorId,
  readCookie,
  signVisitorId,
  verifyVisitorCookie,
} from './visitor-cookie.js';

const SECRET = 'unit-test-visitor-secret-0123456789ab';

describe('cookie de visitante', () => {
  it('una cookie firmada por el servidor se verifica y devuelve el id', () => {
    const id = newVisitorId();
    expect(verifyVisitorCookie(SECRET, signVisitorId(SECRET, id))).toBe(id);
  });

  it('una firma alterada, ajena o truncada se rechaza', () => {
    const id = newVisitorId();
    const signed = signVisitorId(SECRET, id);
    expect(verifyVisitorCookie(SECRET, `${signed}x`)).toBeNull();
    expect(verifyVisitorCookie(SECRET, signed.slice(0, -2))).toBeNull();
    expect(verifyVisitorCookie(SECRET, `${id}.`)).toBeNull();
    expect(verifyVisitorCookie(SECRET, id)).toBeNull();
    expect(
      verifyVisitorCookie('otro-secreto-otro-secreto-otro-secret', signed),
    ).toBeNull();
    // Another id with the first id's signature.
    const other = newVisitorId();
    expect(
      verifyVisitorCookie(SECRET, `${other}.${signed.slice(37)}`),
    ).toBeNull();
  });

  it('rechaza valores vacíos o que no son un UUID', () => {
    expect(verifyVisitorCookie(SECRET, undefined)).toBeNull();
    expect(verifyVisitorCookie(SECRET, '')).toBeNull();
    expect(
      verifyVisitorCookie(
        SECRET,
        `not-a-uuid-not-a-uuid-not-a-uuid-xx.${'a'.repeat(43)}`,
      ),
    ).toBeNull();
  });

  it('lee su cookie del encabezado Cookie', () => {
    expect(
      readCookie('a=1; dentsupply.visitor=abc; b=2', 'dentsupply.visitor'),
    ).toBe('abc');
    expect(readCookie('a=1', 'dentsupply.visitor')).toBeUndefined();
    expect(readCookie(undefined, 'x')).toBeUndefined();
    expect(readCookie('x=%E0%A4%A', 'x')).toBeUndefined();
  });
});
